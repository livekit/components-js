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

import { ThreadClient, threadItemToThreadMessage } from '../thread-client/ThreadClient';
import type { ThreadMessage } from '../thread-client/thread-message';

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
}

/** An error thrown by {@link A2ATransport} (and {@link agentEndpointUrl}). */
export class A2ATransportError extends Error {
  readonly reason: A2ATransportErrorReason;
  readonly reasonName: string;
  /** The HTTP status, when the error came from a response; otherwise undefined. */
  readonly status?: number;

  constructor(reason: A2ATransportErrorReason, message: string, options?: { status?: number }) {
    super(message);
    this.name = 'A2ATransportError';
    this.reason = reason;
    this.reasonName = A2ATransportErrorReason[reason];
    this.status = options?.status;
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
};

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

// Each SSE `data:` frame is a JSON-RPC envelope wrapping a StreamResponse in `result`.
type JsonRpcStreamFrame = {
  id: number;
  jsonrpc: '2.0';
  result: A2aStreamResponse;
};

type StreamFrame = JsonRpcStreamFrame | A2aStreamResponse;

const StreamFrame = {
  /* Each SSE frame is a JSON-RPC envelope: unwrap `result` (fall back to a bare frame). **/
  extractA2AStreamResponse(frame: StreamFrame): A2aStreamResponse {
    return 'result' in frame ? frame.result : frame;
  },
};

/** Per-request parsing state, reset for each turn. */
type TurnState = {
  /** Accumulated artifact (answer) text, keyed by taskId. */
  artifactText: Map<string /* task id */, string>;
  /** The A2A task id for this turn, captured from the first frame that carries one. Used to cancel the
   * task (`tasks/cancel`) when the request is aborted. */
  taskId?: string;
};

/**
 * Settles as `promise` does, or rejects as soon as `signal` aborts — with an {@link A2ATransportError}
 * (reason {@link A2ATransportErrorReason.Aborted}) rather than a native `DOMException`, so callers detect
 * an abort the same way as every other transport failure.
 */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(new A2ATransportError(A2ATransportErrorReason.Aborted, 'The request was aborted.'));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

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

/** Derive the project id (first DNS label) from a LiveKit server URL. */
function projectIdFromServerUrl(serverUrl: string): string {
  try {
    // wss:// -> https://, ws:// -> http://
    const host = new URL(serverUrl.replace(/^ws/, 'http')).hostname;
    return host.split('.')[0] ?? '';
  } catch {
    return '';
  }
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
  private tokenSource: TokenSourceConfigurable | TokenSourceFixed;
  private tokenFetchOptions?: TokenSourceFetchOptions;
  private cachedToken: string | null = null;
  private resolvedBaseUrl: string | null = null;
  private activeControllers = new Set<AbortController>();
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
  constructor(
    tokenSource: TokenSourceConfigurable | TokenSourceFixed,
    options?: A2ATransportConfigurableOptions,
  ) {
    super();
    this.tokenSource = tokenSource;
    // The transport's own options are not token options: a token source refuses unknown ones.
    const { endpoint, baseUrl, threadId, publicApiUrl, ...tokenFetchOptions } =
      options ?? {};
    this.endpoint = endpoint;
    this.baseUrl = baseUrl;
    this._threadId = threadId;
    this.publicApiUrl = publicApiUrl;
    this.tokenFetchOptions = tokenFetchOptions;
  }

  private getCredentials(): Promise<TokenSourceResponseObject> {
    return this.tokenSource instanceof TokenSourceConfigurable
      ? this.tokenSource.fetch(this.tokenFetchOptions ?? {})
      : this.tokenSource.fetch();
  }

  private async getThreadClient(): Promise<ThreadClient> {
    if (!this.threadClient) {
      const options = { baseUrl: this.publicApiUrl };
      this.threadClient =
        this.tokenSource instanceof TokenSourceConfigurable
          ? new ThreadClient(this.tokenSource, { ...this.tokenFetchOptions, ...options })
          : new ThreadClient(this.tokenSource, options);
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
    if (!this._threadId) {
      return { messages: [], olderCursor: null };
    }
    const threadClient = await this.getThreadClient();
    const page = await threadClient.items(
      this._threadId,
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

  /** Prime the transport by fetching credentials and resolving the base URL. "Connecting" in text mode. */
  async connect() {
    const { baseUrl, endpoint } = this;
    if (typeof baseUrl === 'undefined' && typeof endpoint === 'undefined') {
      throw new A2ATransportError(
        A2ATransportErrorReason.NoTextEndpoint,
        'A2ATransport: no text endpoint configured. Set `textEndpoint` on useThread to send text messages.',
      );
    }
    const { serverUrl, participantToken } = await this.getCredentials();
    this.cachedToken = participantToken;
    let raw: string;
    if (typeof baseUrl === 'function') {
      raw = baseUrl(projectIdFromServerUrl(serverUrl));
    } else if (typeof baseUrl === 'string') {
      raw = baseUrl;
    } else {
      raw = agentEndpointUrl(serverUrl, participantToken, endpoint!);
    }
    this.resolvedBaseUrl = raw.replace(/\/$/, '');
  }

  /** Abort any in-flight requests and drop the cached credentials. */
  async disconnect() {
    for (const controller of this.activeControllers) {
      controller.abort();
    }
    this.activeControllers.clear();
    this.cachedToken = null;
    this.resolvedBaseUrl = null;
  }

