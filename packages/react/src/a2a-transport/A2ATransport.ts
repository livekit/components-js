import { log } from '@livekit/components-core';
import {
  decodeTokenPayload,
  TokenSourceConfigurable,
  type TokenSourceFixed,
  type TokenSourceFetchOptions,
  type TokenSourceResponseObject,
} from 'livekit-client';
import { EventEmitter } from 'events';
import type TypedEmitter from 'typed-emitter';

import {
  ThreadClient,
  threadItemToThreadMessage,
  type ThreadClientToken,
  type ThreadClientOptions,
} from '../thread-client/ThreadClient';
import type { ThreadMessage } from '../thread-client/thread-message';
import { projectIdFromServerUrl, ReadWriteLock, untilAborted } from './utils';

/**
 * The A2A "LiveKit agents" extension URI. Sending this in the `A2A-Extensions` request header
 * activates the extension; without it the server degrades to plain-text A2A.
 */
export const A2A_AGENTS_EXTENSION_URI = 'https://livekit.io/a2a/ext/agents/v1';

/** The `tasks/cancel` metadata key the agent reads the cancellation reason from (a string). */
const A2A_CANCEL_REASON_KEY = `${A2A_AGENTS_EXTENSION_URI}/reason`;

/** Why an {@link A2ATransport} operation failed. The error's `reason`; `reasonName` is the key. */
export enum A2ATransportErrorReason {
  NoAgentDispatch = 0,
  NoTextEndpoint = 1,
  MessageStreamFailed = 2,
  CancelTaskFailed = 3,
  Aborted = 4,
  /** The agent answered `message/stream` with a JSON-RPC error; see the error's `rpcCode`. */
  MessageStreamRpcError = 5,
  /** The agent answered `tasks/cancel` with a JSON-RPC error; see the error's `rpcCode`. */
  CancelTaskRpcError = 6,
  /**
   * The credentials couldn't be fetched: the token source failed or timed out. `cause` holds the
   * underlying error.
   */
  CredentialsFailed = 7,
}

/** An error thrown by {@link A2ATransport} (and {@link agentEndpointUrl}). */
export class A2ATransportError extends Error {
  readonly reason: A2ATransportErrorReason;
  readonly reasonName: string;
  /** The HTTP status, when the error came from a response; otherwise undefined. */
  readonly status?: number;
  /** The JSON-RPC error `code`, when the agent answered with a JSON-RPC error; otherwise undefined. */
  readonly rpcCode?: number;

  constructor(
    reason: A2ATransportErrorReason,
    message: string,
    options?: { status?: number; rpcCode?: number; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'A2ATransportError';
    this.reason = reason;
    this.reasonName = A2ATransportErrorReason[reason];
    this.status = options?.status;
    this.rpcCode = options?.rpcCode;
  }

  /** The credentials couldn't be fetched; `cause` is the token source's error. */
  static credentialsFailed(cause: unknown): A2ATransportError {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return new A2ATransportError(
      A2ATransportErrorReason.CredentialsFailed,
      `Failed to fetch the credentials: ${detail}`,
      { cause },
    );
  }

  /** The request (or the wait for a transport) was canceled. */
  static aborted(message: string): A2ATransportError {
    return new A2ATransportError(A2ATransportErrorReason.Aborted, message);
  }
}

/**
 * Overrides the base URL of the A2A interface, which is otherwise built from the token (see
 * {@link agentEndpointUrl}): a URL, or a callback building one from the project id (the first DNS
 * label of the credentials' `serverUrl`). `/v1` is appended to it. Only needed to reach something
 * other than a LiveKit Cloud agent, such as a local mock: `() => 'http://localhost:8787/fare-desk'`.
 */
export type A2ATransportBaseUrl = string | ((projectId: string) => string);

/** Options for constructing a {@link A2ATransport} (its own, apart from the token source). */
export type A2ATransportOptions = {
  /**
   * The name of the agent's text endpoint (`a2a_session(endpoint=...)`), such as `chat`. The
   * transport finds it under the agent and deployment its token names. Optional so a voice-only
   * session can still construct a transport; requestMessageStream fails if neither this nor `baseUrl`
   * is set.
   */
  endpoint?: string;

  /** Overrides the A2A interface's URL, which is otherwise built from the token and `endpoint`. */
  baseUrl?: A2ATransportBaseUrl;

  /**
   * Optional seed conversation id (A2A `contextId`). Normally leave this unset: the agent creates a
   * thread on the first message and returns its id, which the transport then reuses for the rest of
   * the conversation. Passing a `contextId` the server doesn't know about fails with `thread-not-found`.
   */
  threadId?: string;

  /**
   * Overrides the Public API base URL used to read thread history, which is otherwise derived from the
   * credentials' `serverUrl` (e.g. to point at a local mock).
   */
  publicApiUrl?: string;
};

/**
 * The options of an {@link A2ATransport} built from a configurable token source: the options its
 * token is fetched with, and the transport's own.
 */
export type A2ATransportConfigurableOptions = TokenSourceFetchOptions & A2ATransportOptions;

/** Options passed to {@link A2ATransport.loadThreadMessagesPage}. */
export type LoadThreadMessagesPageOptions = {
  /** Items per page. */
  pageSize: number;
  /** The cursor of the page to load (an `olderCursor` from a previous page); omit for the latest. */
  cursor?: string;
  /** Only this partition's items (the API calls it `agent`); omit for every partition's. */
  agent?: string;
  /**
   * The thread to read, when the transport has not yet established one itself (e.g. a resumed thread
   * whose id came from the token rather than a send's response). Defaults to the transport's current
   * thread.
   */
  threadId?: string;
  signal?: AbortSignal;
};

/** A page of thread history, oldest message first. */
export type ThreadMessagesPage = {
  messages: Array<ThreadMessage>;
  /** The cursor of the next older page, or null when this page reaches the start of the thread. */
  olderCursor: string | null;
};

/** Options passed to {@link A2ATransport.requestMessageStream}. */
export type RequestMessageStreamOptions = {
  /** Optional external abort signal; aborting it terminates the in-flight request. */
  signal?: AbortSignal;
};

/** Options for {@link A2ATransport.cancelTask}. */
export type CancelTaskOptions = {
  contextId?: string;
  reason?: string;
  /** Aborts the cancellation request; pass `AbortSignal.timeout(...)` to bound how long it may take. */
  signal?: AbortSignal;
};

/** How long the cancel sent automatically when a turn's signal aborts may take before it is dropped. */
const ABORT_CANCEL_TIMEOUT_MILLISECONDS = 10_000;

// A minimal, permissive view of the A2A ProtoJSON frame shapes this prototype consumes.
type A2aPart = {
  text?: string;
  data?: unknown;
  metadata?: Record<string, unknown>;
};

type A2aMessage = {
  messageId?: string;
  contextId?: string;
  role?: string;
  parts?: Array<A2aPart>;
};

type A2aArtifact = {
  artifactId: string;
  name: string;
  parts?: Array<A2aPart>;
};

enum A2aTaskState {
  /** reserved (0); the codec treats it as working */
  Unspecified = 'TASK_STATE_UNSPECIFIED',
  /** Achnowledgement of task by agent */
  Submitted = 'TASK_STATE_SUBMITTED',
  /* Task is in progress (non terminal state) */
  Working = 'TASK_STATE_WORKING',
  /** The task is paused, awaiting user input (stream closes) */
  InputRequired = 'TASK_STATE_INPUT_REQUIRED',
  /** Pauses the task, awaiting auth */
  AuthRequired = 'TASK_STATE_AUTH_REQUIRED',
  /** Task is completed (terminal state) */
  Completed = 'TASK_STATE_COMPLETED',
  /** Task has failed (terminal state) */
  Failed = 'TASK_STATE_FAILED',
  /** Task is cancelled (terminal state) */
  Cancelled = 'TASK_STATE_CANCELED',
  /** Task is rejected (terminal state) */
  Rejected = 'TASK_STATE_REJECTED',
}

/**
 * A normalized text-turn lifecycle state (an {@link A2aTaskState}, without the wire spelling). Surfaced
 * to consumers so they don't have to speak the raw A2A enum. The terminal states are
 * `completed`/`failed`/`canceled`, and `input-required`/`auth-required` are the paused states (the
 * stream closes awaiting more input).
 */
export type TextTurnState =
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'auth-required'
  | 'completed'
  | 'failed'
  | 'canceled';

/** Map a raw A2A task state onto the normalized {@link TextTurnState}. */
function normalizeTaskState(state: A2aTaskState): TextTurnState {
  switch (state) {
    case A2aTaskState.Submitted:
      return 'submitted';
    case A2aTaskState.InputRequired:
      return 'input-required';
    case A2aTaskState.AuthRequired:
      return 'auth-required';
    case A2aTaskState.Completed:
      return 'completed';
    case A2aTaskState.Failed:
    case A2aTaskState.Rejected:
      return 'failed';
    case A2aTaskState.Cancelled:
      return 'canceled';
    case A2aTaskState.Working:
    case A2aTaskState.Unspecified:
    default:
      return 'working';
  }
}

/** Join an A2A message's text parts into one string (dropping empty/non-text parts). */
function joinTextParts(message: A2aMessage | undefined): string {
  return (message?.parts ?? [])
    .filter(
      (part): part is A2aPart & { text: string } =>
        typeof part.text === 'string' && part.text.length > 0,
    )
    .map((part) => part.text)
    .join('');
}

/**
 * Build the {@link TextTurnFailure} for a `failed`/`rejected` turn from the stream frame's terminal
 * status update: the status message's text becomes `message`. Returns `undefined` when there's nothing
 * to report (so the caller falls back to a generic message).
 */
function extractTurnFailure(response: A2aStreamResponse): TextTurnFailure | undefined {
  const message = joinTextParts(response.statusUpdate?.status?.message);
  return message ? { message } : undefined;
}

/**
 * Why a text turn ended in `failed`: the agent's explanation, pulled from the terminal status update's
 * message text (e.g. "thread-not-found", or a sentence).
 */
export type TextTurnFailure = {
  message?: string;
};

/**
 * An item yielded while consuming a text turn ({@link A2ATransport.requestMessageStream}): a message
 * (a {@link ThreadMessage}, always a `text` one) to upsert, a turn-state transition (so the caller can
 * reflect input-required / failed / completed, which the plain message stream can't express), or the
 * text of a `working` status update (`taskStatus`, such as "Checking the calendar."), which says what
 * the agent is doing rather than being part of the conversation.
 *
 * The `taskState` item is itself discriminated on `state`: only a `failed` transition carries
 * `failure` (the agent's reason), so the detail is present exactly when there is one.
 */
export type TextTurnStreamItem =
  | { kind: 'message'; message: ThreadMessage }
  | { kind: 'taskState'; state: Exclude<TextTurnState, 'failed'> }
  | { kind: 'taskState'; state: 'failed'; failure?: TextTurnFailure }
  | { kind: 'taskStatus'; text: string };

type A2aStreamResponse = {
  /**
   * A bare, self-contained agent message with no task lifecycle. The LiveKit agent never emits this
   * (it always wraps a turn in a task); it is the generic A2A "direct reply" profile, used by agents
   * that don't speak the LiveKit a2a extension. Treat it as a complete message, not a delta.
   */
  message?: A2aMessage;
  task?: {
    contextId: string;
    id: string;
    status: {
      state: A2aTaskState;
      timestamp?: string;
    };
  };
  statusUpdate?: {
    taskId: string;
    contextId: string;
    status: {
      state: A2aTaskState;
      timestamp?: string;
      message?: A2aMessage;
    };
  };
  artifactUpdate?: {
    taskId: string;
    contextId: string;
    artifact: A2aArtifact;
    /** Should the given data in `artifact` append or overwrite the artifact contents? */
    append?: boolean;
    /** Is this the final chunk in the artifact? */
    lastChunk?: boolean;
  };
};

const A2aStreamResponse = {
  getContextId(response: A2aStreamResponse) {
    return (
      response.task?.contextId ??
      response.statusUpdate?.contextId ??
      response.artifactUpdate?.contextId ??
      response.statusUpdate?.status?.message?.contextId ??
      response.message?.contextId
    );
  },
  getTaskId(response: A2aStreamResponse) {
    return response.task?.id ?? response.statusUpdate?.taskId ?? response.artifactUpdate?.taskId;
  },
};

/** A JSON-RPC 2.0 error object. */
type JsonRpcError = {
  code: number;
  message: string;
  data?: unknown;
};

/**
 * A JSON-RPC 2.0 response envelope: exactly one of `result` (success) or `error` (failure). Each SSE
 * `data:` frame of `message/stream` is one, wrapping a StreamResponse in `result`.
 */
type JsonRpcResponse<Result> =
  | { jsonrpc: '2.0'; id: number | string | null; result: Result }
  | { jsonrpc: '2.0'; id: number | string | null; error: JsonRpcError };

type StreamFrame = JsonRpcResponse<A2aStreamResponse> | A2aStreamResponse;

/** A parsed JSON-RPC response: the result on success, else the error. */
type JsonRpcOutcome<Result> =
  { kind: 'result'; result: Result } | { kind: 'error'; error: JsonRpcError };

function isJsonRpcError(value: unknown): value is JsonRpcError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as JsonRpcError).code === 'number' &&
    typeof (value as JsonRpcError).message === 'string'
  );
}

const StreamFrame = {
  /**
   * Sort a frame into its JSON-RPC shape: an `error` envelope, or a `result` envelope (unwrapped). A
   * frame that is neither is taken as a bare StreamResponse.
   */
  parse(frame: StreamFrame): JsonRpcOutcome<A2aStreamResponse> {
    if ('error' in frame && isJsonRpcError(frame.error)) {
      return { kind: 'error', error: frame.error };
    }
    if ('result' in frame) {
      return { kind: 'result', result: frame.result };
    }
    return { kind: 'result', result: frame as A2aStreamResponse };
  },
};

/** The blank line ending a server-sent event, with LF or CRLF line endings. */
const SSE_EVENT_SEPARATOR = /\r\n\r\n|\n\n/;

/** Whether a response's `Content-Type` is JSON (`application/json`, or a `+json` type). */
function isJsonContentType(contentType: string | null): boolean {
  const mediaType = (contentType ?? '').split(';')[0].trim().toLowerCase();
  return mediaType === 'application/json' || mediaType.endsWith('+json');
}

/** Per-request parsing state, reset for each turn. */
type TurnState = {
  /**
   * Accumulated artifact (answer) text, keyed by task id and then artifact id: a task may stream more
   * than one artifact, each its own bubble.
   */
  artifactText: Map<string /* task id */, Map<string /* artifact id */, string>>;
  /** The A2A task id for this turn, captured from the first frame that carries one. Used to cancel the
   * task (`tasks/cancel`) when the request is aborted. */
  taskId?: string;
};

/**
 * The URL of an agent's text endpoint, everything before `/v1`:
 * `https://<project host>/agents/<agent>/<deployment>/<endpoint>`. The project host comes from
 * `serverUrl`; the agent and deployment from the token, read from its `agentEndpoint` grant or else
 * its agent dispatch. A token with no deployment reaches the agent `lk agent deploy` deployed, served
 * under `_`.
 * @beta
 */
export function agentEndpointUrl(
  serverUrl: string,
  participantToken: string,
  endpoint: string,
): string {
  const payload = decodeTokenPayload(participantToken) as ReturnType<typeof decodeTokenPayload> & {
    agentEndpoint?: { agentName?: string; deployment?: string };
  };
  const dispatch = payload.roomConfig?.agents?.find((agent) => Boolean(agent.agentName));
  const agentName = payload.agentEndpoint?.agentName || dispatch?.agentName;
  if (!agentName) {
    throw new A2ATransportError(
      A2ATransportErrorReason.NoAgentDispatch,
      'A2ATransport: cannot generate the agent endpoint URL — the token contains no agent dispatch ' +
        'metadata. Mint it with an agent dispatch (or an agentEndpoint grant) that names the agent.',
    );
  }
  const deployment = payload.agentEndpoint?.deployment || dispatch?.deployment || '_';
  const host = serverUrl.replace(/^ws/, 'http').replace(/\/+$/, '');
  return `${host}/agents/${encodeURIComponent(agentName)}/${encodeURIComponent(deployment)}/${encodeURIComponent(endpoint)}`;
}

function normalizeRole(roleRaw: string | undefined): 'assistant' | 'user' {
  return roleRaw === 'ROLE_AGENT' || roleRaw === 'agent' || roleRaw === 'assistant'
    ? 'assistant'
    : 'user';
}

type A2ATransportCallbacks = {
  threadStarted: (threadId: string) => void;
};

/**
 * A framework-agnostic transport that speaks the agents-2.0 A2A protocol (JSON-RPC over HTTP+SSE,
 * plus the LiveKit agents extension). It owns all protocol knowledge — auth, conversation id, JSON-RPC
 * framing, SSE parsing, and mapping A2A messages onto `ReceivedChatMessage` — so that consumers
 * (e.g. `useSessionMessages`) stay protocol-agnostic.
 *
 * This is deliberately React-free. The intent is for it to eventually move into client-sdk-js and
 * be usable outside of React.
 */
export class A2ATransport extends (EventEmitter as new () => TypedEmitter<A2ATransportCallbacks>) {
  private endpoint?: string;
  private baseUrl?: A2ATransportBaseUrl;
  // How this transport resolves its server url + token, and how it builds its history client — set once
  // in the constructor from whichever source it was given (a token source, or a server url + token).
  private readonly credentialsFetch: () => Promise<TokenSourceResponseObject>;
  private readonly buildThreadClient: (options: ThreadClientOptions) => ThreadClient;
  private activeControllers = new Set<AbortController>();
  /**
   * Orders requests against connect()/disconnect(): those two take the exclusive side, one at a time,
   * and a request sets up (fetches credentials, registers its controller) holding the shared side. So
   * no request starts while a connect or disconnect is in flight or queued, a disconnect waits for the
   * requests already setting up to register (and then aborts them), and requests run in parallel.
   */
  private requestLock = new ReadWriteLock();
  private nextRequestId = 1;

  // The conversation id. Undefined until the agent assigns one on the first message; reused after.
  private _threadId: string | undefined;

  private publicApiUrl?: string;
  // Reads thread history from the Public API. Built on first use, because its base url comes from the
  // credentials' server url.
  private threadClient: ThreadClient | null = null;

  /**
   * A transport whose token comes from a configurable token source, fetched with the token options in
   * `options` (such as `participantIdentity`), alongside the transport's own options.
   */
  constructor(tokenSource: TokenSourceConfigurable, options?: A2ATransportConfigurableOptions);
  /** A transport whose token comes from a fixed token source. */
  constructor(tokenSource: TokenSourceFixed, options?: A2ATransportOptions);
  /**
   * A transport built directly from a server url and a token (or a function returning the current one),
   * like {@link ThreadClient}. Use this when the credentials have already been resolved — e.g. a React
   * hook that fetches them from a token source and rebuilds the transport when they change.
   */
  constructor(serverUrl: string, token: ThreadClientToken, options?: A2ATransportOptions);
  constructor(
    tokenSourceOrServerUrl: TokenSourceConfigurable | TokenSourceFixed | string,
    tokenOrOptions?: ThreadClientToken | A2ATransportConfigurableOptions,
    serverUrlOptions?: A2ATransportOptions,
  ) {
    super();
    let options: A2ATransportOptions;
    if (typeof tokenSourceOrServerUrl === 'string') {
      const serverUrl = tokenSourceOrServerUrl;
      const token = tokenOrOptions as ThreadClientToken;
      options = serverUrlOptions ?? {};
      this.credentialsFetch = async () => ({
        serverUrl,
        participantToken: typeof token === 'function' ? await token() : token,
      });
      this.buildThreadClient = (clientOptions) => new ThreadClient(serverUrl, token, clientOptions);
    } else {
      const tokenSource = tokenSourceOrServerUrl;
      // The transport's own options are not token options: a token source refuses unknown ones.
      const { endpoint, baseUrl, threadId, publicApiUrl, ...tokenFetchOptions } =
        (tokenOrOptions as A2ATransportConfigurableOptions | undefined) ?? {};
      options = { endpoint, baseUrl, threadId, publicApiUrl };
      this.credentialsFetch =
        tokenSource instanceof TokenSourceConfigurable
          ? () => tokenSource.fetch(tokenFetchOptions)
          : () => tokenSource.fetch();
      this.buildThreadClient =
        tokenSource instanceof TokenSourceConfigurable
          ? (clientOptions) =>
              new ThreadClient(tokenSource, { ...tokenFetchOptions, ...clientOptions })
          : (clientOptions) => new ThreadClient(tokenSource, clientOptions);
    }
    this.endpoint = options.endpoint;
    this.baseUrl = options.baseUrl;
    this._threadId = options.threadId;
    this.publicApiUrl = options.publicApiUrl;
  }

  /** Fetch the credentials, wrapping a failure in a `CredentialsFailed` error. */
  private async getCredentials(): Promise<TokenSourceResponseObject> {
    try {
      return await this.credentialsFetch();
    } catch (err) {
      throw A2ATransportError.credentialsFailed(err);
    }
  }

  private async getThreadClient(): Promise<ThreadClient> {
    if (!this.threadClient) {
      this.threadClient = this.buildThreadClient({
        baseUrl: this.publicApiUrl,
      });
    }
    return this.threadClient;
  }

  /**
   * Load one page of the current thread's history (its chat items, via the Public API), newest page
   * first: omit `cursor` for the latest page, then pass each page's `olderCursor` to page back. Every
   * item kind is returned (text, tool calls, handoffs, …), oldest first within the page. Returns an
   * empty page when there is no thread yet.
   */
  async loadThreadMessagesPage(
    options: LoadThreadMessagesPageOptions,
  ): Promise<ThreadMessagesPage> {
    const threadId = options.threadId ?? this._threadId;
    if (!threadId) {
      return { messages: [], olderCursor: null };
    }
    const threadClient = await this.getThreadClient();
    const page = await threadClient.items(
      threadId,
      {
        sortOrder: 'desc',
        limit: options.pageSize,
        pageToken: options.cursor,
        agent: options.agent,
      },
      { signal: options.signal },
    );

    const messages: Array<ThreadMessage> = [];
    // The page arrives newest first; return it oldest first.
    for (const item of [...page.results].reverse()) {
      const message = threadItemToThreadMessage(item);
      if (message) {
        messages.push(message);
      }
    }
    return { messages, olderCursor: page.nextPageToken };
  }

  /** The thread id, once the agent has assigned one. */
  get threadId(): string | undefined {
    return this._threadId;
  }

  /**
   * Fetch the credentials and resolve the endpoint's base URL for one request. Deliberately not cached:
   * every request asks the token source again, so an expired token is replaced by a fresh one — caching
   * (and refreshing before expiry) is the token source's job.
   */
  private async resolveRequestTarget(): Promise<{ token: string; baseUrl: string }> {
    const { baseUrl, endpoint } = this;
    if (typeof baseUrl === 'undefined' && typeof endpoint === 'undefined') {
      throw new A2ATransportError(
        A2ATransportErrorReason.NoTextEndpoint,
        'A2ATransport: no text endpoint configured. Set `textEndpoint` on useThread to send text messages.',
      );
    }
    const { serverUrl, participantToken } = await this.getCredentials();
    let raw: string;
    if (typeof baseUrl === 'function') {
      raw = baseUrl(projectIdFromServerUrl(serverUrl));
    } else if (typeof baseUrl === 'string') {
      raw = baseUrl;
    } else {
      raw = agentEndpointUrl(serverUrl, participantToken, endpoint!);
    }
    return { token: participantToken, baseUrl: raw.replace(/\/$/, '') };
  }

  /**
   * Check that the transport can reach its endpoint: fetch the credentials and resolve the base URL,
   * rejecting if either fails. "Connecting" in text mode. Optional — every request resolves its own
   * credentials — but it surfaces a misconfiguration before the first message is sent.
   */
  async connect() {
    const unlock = await this.requestLock.lockWrite();
    try {
      await this.resolveRequestTarget();
    } finally {
      unlock();
    }
  }

  /**
   * Abort any in-flight requests. Waits for requests still setting up to register first, so they are
   * aborted too rather than slipping through.
   */
  async disconnect() {
    const unlock = await this.requestLock.lockWrite();
    try {
      for (const controller of this.activeControllers) {
        controller.abort();
      }
      this.activeControllers.clear();
    } finally {
      unlock();
    }
  }

  /**
   * Run a request's setup holding the shared side of {@link requestLock}: it waits out any connect() or
   * disconnect() in flight or queued, and keeps new ones waiting until `setup` settles, while other
   * requests set up alongside it. If `signal` aborts while waiting for the lock, rejects with
   * `abortError()` — and the hold, once it is granted anyway, is released straight away.
   */
  private async withRequestSetup<T>(
    signal: AbortSignal | undefined,
    abortError: () => Error,
    setup: () => Promise<T>,
  ): Promise<T> {
    const lockRead = this.requestLock.lockRead();
    let unlock: () => void;
    try {
      unlock = await untilAborted(lockRead, signal, abortError);
    } catch (err) {
      void lockRead.then((release) => release());
      throw err;
    }
    try {
      return await setup();
    } finally {
      unlock();
    }
  }

  /**
   * POST a user message (JSON-RPC `message/stream`) and consume the SSE response, returning a
   * stream containing an entry for every message the agent produces. Resolves once the response
   * stream is fully consumed (or rejects if it fails / is aborted).
   */
  async requestMessageStream(text: string, options: RequestMessageStreamOptions = {}) {
    const abortError = () =>
      new A2ATransportError(A2ATransportErrorReason.Aborted, 'The request was aborted.');
    const { token, baseUrl, controller } = await this.withRequestSetup(
      options.signal,
      abortError,
      async () => {
        // Fetching credentials can take a round trip (or hang); an abort meanwhile ends the request.
        const target = await untilAborted(this.resolveRequestTarget(), options.signal, abortError);
        // Registered before the lock is released, so a disconnect() queued behind this request finds
        // (and aborts) it.
        const requestController = new AbortController();
        this.activeControllers.add(requestController);
        return { ...target, controller: requestController };
      },
    );

    // Per-turn parsing state. `turn.taskId` is filled in as frames arrive (see handleEvent), so the
    // abort handler below can cancel the agent's task — not just drop the HTTP stream.
    const turn: TurnState = { artifactText: new Map() };

    const signal = options.signal;

    // Tear the request down: stop the HTTP request (and with it any unread body), and drop it from this
    // transport and the caller's signal. Idempotent. Runs when the stream ends however it ends — fully
    // read, failed, or abandoned by a consumer that stopped iterating — and when the caller's signal
    // aborts, which also covers a stream that was never iterated (its `finally` never runs).
    const cleanup = () => {
      signal?.removeEventListener('abort', onExternalAbort);
      this.activeControllers.delete(controller);
      controller.abort();
    };

    const onExternalAbort = () => {
      // Cancel the live A2A task (best effort, fire-and-forget) before aborting the stream, so the agent
      // actually stops working rather than only losing its listener. No task id yet (aborted before the
      // first frame) → nothing server-side to cancel, so just drop the stream.
      if (turn.taskId) {
        // The A2A reason must be a string: pass a string reason as-is, an Error's message, else a default.
        let reason: string;
        if (typeof signal?.reason === 'string') {
          reason = signal.reason;
        } else if (signal?.reason instanceof Error) {
          reason = signal.reason.message;
        } else {
          reason = 'client aborted';
        }
        // Fire-and-forget, so bound it: nobody else can abort it if the endpoint stops responding.
        const cancelSignal = AbortSignal.timeout(ABORT_CANCEL_TIMEOUT_MILLISECONDS);
        void this.cancelTask(turn.taskId, { reason, signal: cancelSignal }).catch((err) =>
          log.warn('A2ATransport: failed to cancel task on abort', err),
        );
      }
      cleanup();
    };
    signal?.addEventListener('abort', onExternalAbort);
    // Already aborted before we started → abort the request now (addEventListener wouldn't fire).
    if (signal?.aborted) {
      onExternalAbort();
    }

    this.nextRequestId += 1;
    const messageId = crypto.randomUUID();

    // Omit contextId until the agent has assigned one. Sending an unknown contextId fails with
    // `thread-not-found`; omitting it makes the agent create a thread and return its id.
    const message: Record<string, unknown> = { messageId, role: 'ROLE_USER', parts: [{ text }] };
    if (this._threadId) {
      message.contextId = this._threadId;
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/v1`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/a2a+json',
          // message/stream replies over SSE; advertise that we accept the event stream.
          Accept: 'text/event-stream',
          'A2A-Extensions': A2A_AGENTS_EXTENSION_URI,
          'A2A-Version': '1.0',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: this.nextRequestId,
          method: 'message/stream',
          params: { message },
        }),
        signal: controller.signal,
      });
    } catch (err) {
      cleanup();
      // An abort (the caller's signal, or disconnect()) surfaces as a native AbortError; normalize it.
      throw controller.signal.aborted
        ? new A2ATransportError(A2ATransportErrorReason.Aborted, 'The request was aborted.')
        : err;
    }

    if (!response.ok || !response.body) {
      cleanup();
      throw new A2ATransportError(
        A2ATransportErrorReason.MessageStreamFailed,
        `A2ATransport.requestMessageStream failed: HTTP ${response.status}`,
        { status: response.status },
      );
    }

    // message/stream replies over SSE, but an agent may answer with one plain JSON-RPC response
    // instead (typically an error); read that whole rather than looking for SSE events in it.
    const format = isJsonContentType(response.headers.get('content-type')) ? 'json' : 'sse';
    return this.processMessageStreamBody(response.body, format, turn, cleanup, controller.signal);
  }

  /**
   * Cancel a running A2A task (JSON-RPC `tasks/cancel`). Best effort: callers fire-and-forget it (it is
   * invoked automatically when a `requestMessageStream` signal is aborted). Rejects on a non-2xx
   * response so the caller can log it, and with an `Aborted` error if `options.signal` aborts first.
   */
  async cancelTask(taskId: string, options: CancelTaskOptions = {}) {
    const abortError = () =>
      new A2ATransportError(A2ATransportErrorReason.Aborted, 'The request was aborted.');
    const { token, baseUrl } = await this.withRequestSetup(options.signal, abortError, () =>
      untilAborted(this.resolveRequestTarget(), options.signal, abortError),
    );

    // The task methods identify the thread with `contextId` beside the task `id`; the server rejects a
    // task-only ref. Default to this transport's thread id (the task always belongs to it).
    const contextId = options.contextId ?? this._threadId;

    this.nextRequestId += 1;
    const params: Record<string, unknown> = { id: taskId };
    if (contextId) {
      params.contextId = contextId;
    }
    if (options.reason) {
      params.metadata = { [A2A_CANCEL_REASON_KEY]: options.reason };
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/v1`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/a2a+json',
          'A2A-Extensions': A2A_AGENTS_EXTENSION_URI,
          'A2A-Version': '1.0',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: this.nextRequestId,
          method: 'tasks/cancel',
          params,
        }),
        signal: options.signal,
      });
    } catch (err) {
      // An abort surfaces as a native AbortError (or TimeoutError); normalize it.
      throw options.signal?.aborted ? abortError() : err;
    }

    if (!response.ok) {
      throw new A2ATransportError(
        A2ATransportErrorReason.CancelTaskFailed,
        `A2ATransport.cancelTask failed: HTTP ${response.status}`,
        { status: response.status },
      );
    }

    // An HTTP 200 can still carry a JSON-RPC error (e.g. the task already finished): check the envelope.
    let text: string;
    try {
      text = await response.text();
    } catch (err) {
      throw options.signal?.aborted ? abortError() : err;
    }
    let envelope: Partial<JsonRpcResponse<unknown>> | undefined;
    try {
      envelope = text ? (JSON.parse(text) as Partial<JsonRpcResponse<unknown>>) : undefined;
    } catch {
      throw new A2ATransportError(
        A2ATransportErrorReason.CancelTaskFailed,
        'A2ATransport.cancelTask failed: the response is not valid JSON',
        { status: response.status },
      );
    }
    if (envelope && 'error' in envelope && isJsonRpcError(envelope.error)) {
      throw new A2ATransportError(
        A2ATransportErrorReason.CancelTaskRpcError,
        `A2ATransport.cancelTask failed: ${envelope.error.message} (JSON-RPC error ${envelope.error.code})`,
        { status: response.status, rpcCode: envelope.error.code },
      );
    }
  }

  private async *processMessageStreamBody(
    body: ReadableStream<Uint8Array<ArrayBufferLike>>,
    format: 'sse' | 'json',
    turn: TurnState,
    cleanup: () => void,
    signal: AbortSignal,
  ): AsyncGenerator<TextTurnStreamItem> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        let done: boolean;
        let value: Uint8Array | undefined;
        try {
          ({ done, value } = await reader.read());
        } catch (err) {
          // An abort mid-stream surfaces as a native AbortError; normalize it like the other paths.
          throw signal.aborted
            ? new A2ATransportError(A2ATransportErrorReason.Aborted, 'The request was aborted.')
            : err;
        }
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        if (format === 'json') {
          // One JSON document: read it all, then handle it below.
          continue;
        }

        // SSE events are separated by a blank line, with LF or CRLF line endings. The buffer keeps
        // everything not yet handled, so a separator split across two reads is still found.
        let boundary: RegExpExecArray | null;
        while ((boundary = SSE_EVENT_SEPARATOR.exec(buffer)) !== null) {
          const rawEvent = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          yield* this.handleEvent(rawEvent, turn);
        }
      }
      if (format === 'json') {
        let frame: StreamFrame;
        try {
          frame = JSON.parse(buffer) as StreamFrame;
        } catch {
          throw new A2ATransportError(
            A2ATransportErrorReason.MessageStreamFailed,
            'A2ATransport.requestMessageStream failed: the response is not valid JSON',
          );
        }
        yield* this.handleFrame(frame, turn);
      } else if (buffer.trim().length > 0) {
        yield* this.handleEvent(buffer, turn);
      }
    } finally {
      // Also reached when the consumer stops iterating early (`break`/`return`): stop reading the rest.
      cleanup();
      reader.cancel().catch(() => {});
    }
  }

  private *handleEvent(rawEvent: string, turn: TurnState): Generator<TextTurnStreamItem> {
    const dataPayload = rawEvent
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .join('\n');
    if (!dataPayload) {
      return;
    }

    let envelope: StreamFrame;
    try {
      envelope = JSON.parse(dataPayload) as StreamFrame;
    } catch {
      return;
    }
    yield* this.handleFrame(envelope, turn);
  }

  private *handleFrame(envelope: StreamFrame, turn: TurnState): Generator<TextTurnStreamItem> {
    const outcome = StreamFrame.parse(envelope);
    if (outcome.kind === 'error') {
      throw new A2ATransportError(
        A2ATransportErrorReason.MessageStreamRpcError,
        `A2ATransport.requestMessageStream failed: ${outcome.error.message} (JSON-RPC error ${outcome.error.code})`,
        { rpcCode: outcome.error.code },
      );
    }
    const response = outcome.result;

    // Capture the agent-assigned conversation id from the first frame that carries one, so later
    // turns reuse it. The agent creates a thread on the first (contextId-less) message.
    const contextId = A2aStreamResponse.getContextId(response);
    if (contextId && !this._threadId) {
      this._threadId = contextId;
      this.emit('threadStarted', this._threadId);
    }

    // Capture the turn's task id from the first frame that carries one, so an abort can cancel it.
    if (!turn.taskId) {
      turn.taskId = A2aStreamResponse.getTaskId(response);
    }

    // 1. Bare message: a complete, self-contained agent message with no task lifecycle. Emitted by
    // generic A2A agents that don't speak the LiveKit extension (the LiveKit agent never sends it).
    const bareMessage = response.message;
    if (bareMessage?.parts) {
      const text = bareMessage.parts
        .filter((part) => typeof part.text === 'string' && part.text.length > 0)
        .map((part) => part.text)
        .join('');
      if (text) {
        const role = normalizeRole(bareMessage.role);
        yield {
          kind: 'message',
          message: {
            type: 'text',
            id: bareMessage.messageId ?? crypto.randomUUID(),
            text,
            // Messages have no timestamp on the wire; stamp with arrival time.
            timestamp: Date.now(),
            role,
            modality: 'text',
            status: 'complete',
          },
        };
      }
    }

    // 2. Status-update messages (text parts only).
    const statusMessage = response.statusUpdate?.status?.message;
    const statusState = response.statusUpdate?.status?.state;
    if (statusMessage?.parts) {
      const text = statusMessage.parts
        .filter((part) => typeof part.text === 'string' && part.text.length > 0)
        .map((part) => part.text)
        .join('');
      // A `working` update's text is progress ("Checking the calendar."): what the agent is doing, not
      // part of the conversation. The thread doesn't keep it, so it isn't a message.
      const isProgress = statusState !== undefined && normalizeTaskState(statusState) === 'working';
      if (isProgress) {
        if (text) {
          yield { kind: 'taskStatus', text };
        }
      } else {
        // The LiveKit agent repeats the streamed artifact answer as the turn's terminal status message
        // (same taskId, a new messageId). Emitting it would upsert a second copy of the bubble that the
        // artifact chunks already rendered, so drop it when this task already streamed an artifact
        // holding this exact text. Agents that answer only via status messages (no artifact for the
        // task) have no such entry and still fall through to emit normally.
        const taskId = response.statusUpdate?.taskId;
        const taskArtifacts =
          typeof taskId === 'string' ? turn.artifactText.get(taskId) : undefined;
        const isArtifactEcho = [...(taskArtifacts?.values() ?? [])].some(
          (artifactText) => artifactText === text,
        );
        if (text && !isArtifactEcho) {
          yield {
            kind: 'message',
            message: {
              type: 'text',
              id: statusMessage.messageId ?? crypto.randomUUID(),
              text,
              // Messages have no timestamp on the wire; stamp with arrival time.
              timestamp: Date.now(),
              role: normalizeRole(statusMessage.role),
              modality: 'text',
              status: 'complete',
            },
          };
        }
      }
    }

    // 3. Artifact updates: the answer, streamed as append chunks. Accumulate per (task, artifact) and
    // emit under a stable id so each artifact's chunks collapse into one updating bubble.
    const artifactUpdate = response.artifactUpdate;
    if (artifactUpdate?.artifact?.parts) {
      const taskId = artifactUpdate.taskId ?? 'artifact';
      const artifactId = artifactUpdate.artifact.artifactId ?? '';
      let taskArtifacts = turn.artifactText.get(taskId);
      if (!taskArtifacts) {
        taskArtifacts = new Map();
        turn.artifactText.set(taskId, taskArtifacts);
      }
      const chunk = artifactUpdate.artifact.parts
        .filter((part) => typeof part.text === 'string' && part.text.length > 0)
        .map((part) => part.text)
        .join('');
      const prior = artifactUpdate.append ? (taskArtifacts.get(artifactId) ?? '') : '';
      const accumulated = prior + chunk;
      taskArtifacts.set(artifactId, accumulated);
      if (accumulated.length > 0) {
        yield {
          kind: 'message',
          message: {
            type: 'text',
            id: `artifact:${taskId}:${artifactId}`,
            text: accumulated,
            // Messages have no timestamp on the wire; stamp with arrival time.
            timestamp: Date.now(),
            role: 'assistant',
            modality: 'text',
            // The streamed answer is still arriving until its last chunk.
            status: artifactUpdate.lastChunk ? 'complete' : 'streaming',
          },
        };
      }
    }

    // 4. Task lifecycle: surface the turn's state transitions so the caller can reflect
    // input-required / failed / completed (yielded after any message in the same frame, so an
    // input-required prompt's text is upserted before the paused state is signalled).
    const taskState = response.task?.status?.state ?? response.statusUpdate?.status?.state;
    if (taskState) {
      const state = normalizeTaskState(taskState);
      if (state === 'failed') {
        // Carry the agent's reason (the terminal status message) so the caller can say why it failed,
        // instead of only a generic "couldn't complete the request".
        yield { kind: 'taskState', state, failure: extractTurnFailure(response) };
      } else {
        yield { kind: 'taskState', state };
      }
    }

    // TODO(text-mode): data parts (delegations/chat-ctx), interruptions, and directives are still
    // dropped. Supporting them requires extending `ThreadMessage`.
  }
}
