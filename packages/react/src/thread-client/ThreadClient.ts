import {
  decodeTokenPayload,
  TokenSourceConfigurable,
  type TokenSourceFetchOptions,
  type TokenSourceFixed,
  type TokenSourceResponseObject,
} from 'livekit-client';

import { untilAborted } from '../a2a-transport/utils';
import type { ThreadMessage, ThreadMessageRole } from './thread-message';
import type { components } from './threads-api.generated';

/**
 * Protocol-level thread types, derived from the LiveKit Public API OpenAPI schema
 * (`threads.openapi.json`, itself generated from the `livekit.agent.*` protobufs) by
 * `pnpm --filter @livekit/components-react gen:thread-api`. Don't edit these shapes by hand — change
 * the vendored schema (or its upstream proto) and regenerate.
 *
 * Hand-written concessions: openapi-typescript renders a protobuf `oneof` as a union of single-key
 * objects, but the mapper below reads a oneof as a flat "at most one key set" view, so `AgentChatItem`
 * and `AgentChatContent` keep that flat shape by hand (with member types from the generated schema);
 * and the user-facing {@link AgentThread} is a hand-written mirror of the generated wire type
 * ({@link AgentThreadWire}) with nullable instead of optional keys.
 */
type Schemas = components['schemas'];

/**
 * The raw protojson wire shape of `livekit.agent.AgentThread.Thread`, as the Public API returns it:
 * every field optional, because protojson omits defaults. Internal — {@link ThreadClient} normalizes it
 * into the user-facing {@link AgentThread} before returning, so this name is not part of the public API.
 */
type AgentThreadWire = Schemas['livekit.agent.AgentThread.Thread'];

/**
 * A thread (`AT_…`) as returned by {@link ThreadClient}. The user-facing shape: every field is always
 * present, taking `null` where the wire omitted it, so callers never have to juggle optional keys. A
 * hand-written mirror of {@link AgentThreadWire} (which {@link ThreadClient} normalizes into this).
 * @beta
 */
export type AgentThread = {
  /** The thread's id (`AT_…`). */
  threadId: string | null;
  /** The scope the thread was created in (typically the user's identity). */
  scope: string | null;
  attributes: Record<string, string> | null;
  /** RFC3339 timestamp. */
  createdAt: string | null;
  /** RFC3339 timestamp. */
  lastActive: string | null;
  /** `lastActive + idleTtl`; once it passes, the thread and its database are deleted. RFC3339. */
  expiresAt: string | null;
  /** A protojson duration, e.g. `"3600s"`. */
  idleTtl: string | null;
  /** The thread's database (`DB_…`), created with the thread. */
  databaseId: string | null;
};

/** Normalize a wire thread (optional keys) into the user-facing {@link AgentThread} (nullable keys). */
function toAgentThread(wire: AgentThreadWire): AgentThread {
  return {
    threadId: wire.threadId ?? null,
    scope: wire.scope ?? null,
    attributes: wire.attributes ?? null,
    createdAt: wire.createdAt ?? null,
    lastActive: wire.lastActive ?? null,
    expiresAt: wire.expiresAt ?? null,
    idleTtl: wire.idleTtl ?? null,
    databaseId: wire.databaseId ?? null,
  };
}

/** @beta */
export type AgentChatRole = Schemas['livekit.agent.ChatRole'];

/**
 * One content part of a {@link AgentChatMessage}. The protobuf `ChatMessage.ChatContent` is a oneof
 * with only `text` populated today; openapi-typescript renders the open oneof as `{ text } | unknown`,
 * so we keep a flat view until more content kinds exist.
 */
export type AgentChatContent = { text?: string };

/** The protojson form of `livekit.agent.ChatMessage`. @beta */
export type AgentChatMessage = Omit<Schemas['livekit.agent.ChatMessage'], 'content'> & {
  /** Only text content exists today; other content kinds may be added later. */
  content?: Array<AgentChatContent>;
};

/**
 * One chat item: the protojson form of `livekit.agent.ChatContext.ChatItem`, a oneof keyed by the
 * variant's field name. On the wire exactly one variant is set; modeled here as a flat optional view.
 * @beta
 */
export type AgentChatItem = {
  message?: AgentChatMessage;
  functionCall?: Schemas['livekit.agent.FunctionCall'];
  functionCallOutput?: Schemas['livekit.agent.FunctionCallOutput'];
  agentHandoff?: Schemas['livekit.agent.AgentHandoff'];
  agentConfigUpdate?: Schemas['livekit.agent.AgentConfigUpdate'];
};

/** One chat item of one agent in a thread (`livekit.agent.AgentThread.Item`). @beta */
export type AgentThreadItem = Omit<Schemas['livekit.agent.AgentThread.Item'], 'item'> & {
  item?: AgentChatItem;
};

/** @beta */
export type AgentTaskStatus = Schemas['livekit.agent.AgentTask.Status'];

/** A thread's background task (`livekit.agent.AgentTask.Task`). @beta */
export type AgentTask = Schemas['livekit.agent.AgentTask.Task'];

/** Cursor pagination shared by the list calls. @beta */
export type ThreadClientPageOptions = {
  /** The cursor from a previous page's `nextPageToken`; omit to start from the beginning. */
  pageToken?: string;
  /** Maximum results per page; omit to let the server pick. */
  limit?: number;
};

/** A page of results, and the cursor of the next page (`null` on the last page). @beta */
export type ThreadClientPage<T> = {
  results: Array<T>;
  nextPageToken: string | null;
};

/** The second argument of every ThreadClient method: request-level options, apart from the call's own. @beta */
export type ThreadClientRequestOptions = {
  /** Aborts the request when triggered. */
  signal?: AbortSignal;
};

/** @beta */
export type ThreadClientCreateOptions = {
  /**
   * The scope grouping the thread (typically the user's identity), at most 256 bytes. Defaults to the
   * scope of the token's `agentThread` grant, or else its identity.
   */
  scope?: string;
  attributes?: Record<string, string>;
  /** How long the thread lives without activity, in seconds. Omit for the server default. */
  idleTtlSeconds?: number;
};

/** @beta */
export type ThreadClientUpdateOptions = {
  /** Merged into the thread's attributes; an empty string value deletes that key. */
  attributes?: Record<string, string>;
  idleTtlSeconds?: number;
};

/** @beta */
export type ThreadClientListOptions = ThreadClientPageOptions & {
  /**
   * The scope to list. Defaults to the scope of the token's `agentThread` grant, or else its
   * identity.
   */
  scope?: string;
};

/** @beta */
export type ThreadClientItemsOptions = ThreadClientPageOptions & {
  /**
   * Only one partition's items: the `partition_key` of the agent's entry point (`default` unless it sets
   * one). Omit for every partition's.
   */
  agent?: string;
  /** Oldest first (`asc`, the default) or latest first (`desc`, paging back). */
  sortOrder?: 'asc' | 'desc';
};

/** @beta */
export type ThreadClientTasksOptions = ThreadClientPageOptions & {
  /** Only tasks in this status; omit for every status. */
  status?: AgentTaskStatus;
};

/** @beta */
export type ThreadClientOptions = {
  /** Per-request timeout. Defaults to 10 seconds. */
  requestTimeoutMilliseconds?: number;
  /**
   * Overrides the Public API base URL, which is otherwise picked from the credentials' server url: a
   * LiveKit Cloud project uses the Cloud Public API (`https://beta-api.livekit.cloud`, or
   * `https://beta-api.staging.livekit.cloud` for a staging project). Only needed for something else,
   * such as a local mock.
   */
  baseUrl?: string;
};

/**
 * The token a {@link ThreadClient} authenticates with: either a fixed token, or a function returning
 * one (called before every request, so it can hand back a refreshed token).
 * @beta
 */
export type ThreadClientToken = string | (() => string | Promise<string>);

/**
 * The options of a {@link ThreadClient} built from a configurable token source: the options its
 * token is fetched with, and the client's own.
 * @beta
 */
export type ThreadClientConfigurableOptions = TokenSourceFetchOptions & ThreadClientOptions;

/**
 * The canonical numeric gRPC status code for each wire status name (snake_case) — used to turn a
 * string `code` in an error body back into its numeric code (then a reason, via
 * {@link REASON_BY_GRPC_CODE}), so the names are the keys and the codes the values. These code↔name pairs are fixed by gRPC and append-only, so an entry never changes.
 */
const GRPC_CODE_BY_NAME: Record<string, number> = {
  ok: 0,
  canceled: 1,
  unknown: 2,
  invalid_argument: 3,
  deadline_exceeded: 4,
  not_found: 5,
  already_exists: 6,
  permission_denied: 7,
  resource_exhausted: 8,
  failed_precondition: 9,
  aborted: 10,
  out_of_range: 11,
  unimplemented: 12,
  internal: 13,
  unavailable: 14,
  data_loss: 15,
  unauthenticated: 16,
};

/**
 * Why a {@link ThreadClient} request failed: a {@link ThreadClientError}'s `reason`; its `reasonName` is
 * the matching key (e.g. `PermissionDenied`), following livekit-client's reasoned-error convention.
 * Most reasons are the gRPC status the Public API reported (or one inferred from the HTTP status), but
 * the values are not gRPC codes: some reasons come from the client itself, such as `Aborted`.
 */
export enum ThreadClientErrorReason {
  Canceled = 1,
  Unknown = 2,
  InvalidArgument = 3,
  DeadlineExceeded = 4,
  NotFound = 5,
  AlreadyExists = 6,
  PermissionDenied = 7,
  ResourceExhausted = 8,
  FailedPrecondition = 9,
  /** The caller aborted the request with its `signal`. */
  Aborted = 10,
  OutOfRange = 11,
  Unimplemented = 12,
  Internal = 13,
  Unavailable = 14,
  DataLoss = 15,
  Unauthenticated = 16,
  /** The request never got a response, such as a network failure; `cause` holds the fetch error. */
  FetchFailed = 17,
  /** The response body could not be read or is not valid JSON; `cause` holds the underlying error. */
  BodyParseFailed = 18,
  /**
   * The credentials couldn't be fetched: the token source failed or timed out. `cause` holds the
   * underlying error.
   */
  CredentialsFailed = 19,
}

/**
 * The reason for each gRPC status code a Public API error body may carry. `ok` never describes an
 * error, and gRPC's `aborted` (a server-side concurrency conflict) is not the caller aborting, which is
 * what {@link ThreadClientErrorReason.Aborted} means — so neither is listed, and an error naming one
 * falls back on its HTTP status.
 */
const REASON_BY_GRPC_CODE: Partial<Record<number, ThreadClientErrorReason>> = {
  1: ThreadClientErrorReason.Canceled,
  2: ThreadClientErrorReason.Unknown,
  3: ThreadClientErrorReason.InvalidArgument,
  4: ThreadClientErrorReason.DeadlineExceeded,
  5: ThreadClientErrorReason.NotFound,
  6: ThreadClientErrorReason.AlreadyExists,
  7: ThreadClientErrorReason.PermissionDenied,
  8: ThreadClientErrorReason.ResourceExhausted,
  9: ThreadClientErrorReason.FailedPrecondition,
  11: ThreadClientErrorReason.OutOfRange,
  12: ThreadClientErrorReason.Unimplemented,
  13: ThreadClientErrorReason.Internal,
  14: ThreadClientErrorReason.Unavailable,
  15: ThreadClientErrorReason.DataLoss,
  16: ThreadClientErrorReason.Unauthenticated,
};

/** The error code to fall back on when the response body doesn't name one. */
function codeFromHttpStatus(status: number): ThreadClientErrorReason {
  switch (status) {
    case 400:
      return ThreadClientErrorReason.InvalidArgument;
    case 401:
      return ThreadClientErrorReason.Unauthenticated;
    case 403:
      return ThreadClientErrorReason.PermissionDenied;
    case 404:
      return ThreadClientErrorReason.NotFound;
    case 409:
      return ThreadClientErrorReason.AlreadyExists;
    case 429:
      return ThreadClientErrorReason.ResourceExhausted;
    case 501:
      return ThreadClientErrorReason.Unimplemented;
    case 503:
      return ThreadClientErrorReason.Unavailable;
    case 504:
      return ThreadClientErrorReason.DeadlineExceeded;
    default:
      return status >= 500 ? ThreadClientErrorReason.Internal : ThreadClientErrorReason.Unknown;
  }
}

/**
 * An error returned by the Public API (or a failed request). `code` is a gRPC-style status name
 * (`not_found`, `permission_denied`, …); `status` is the HTTP status, or 0 when no response arrived.
 * @beta
 */
export class ThreadClientError extends Error {
  readonly status: number;
  readonly reason: ThreadClientErrorReason;
  readonly reasonName: string;

  constructor(
    status: number,
    reason: ThreadClientErrorReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ThreadClientError';
    this.status = status;
    this.reason = reason;
    this.reasonName = ThreadClientErrorReason[reason];
  }

  /** The credentials couldn't be fetched; `cause` is the token source's error. */
  static credentialsFailed(cause: unknown): ThreadClientError {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return new ThreadClientError(
      0,
      ThreadClientErrorReason.CredentialsFailed,
      `Failed to fetch the credentials: ${detail}`,
      { cause },
    );
  }

  /** The request (or the wait for a client) was canceled before it got a response. */
  static aborted(message: string): ThreadClientError {
    return new ThreadClientError(0, ThreadClientErrorReason.Aborted, message);
  }
}

const DEFAULT_REQUEST_TIMEOUT_MILLISECONDS = 10_000;
const STAGING_PUBLIC_API_URL = 'https://beta-api.staging.livekit.cloud';
const PRODUCTION_PUBLIC_API_URL = 'https://beta-api.livekit.cloud';

/** The project id that names the project of the request's token. */
const PROJECT = 'p_';

/**
 * The Public API base URL for a LiveKit server URL: LiveKit Cloud projects use the Cloud Public API,
 * any other (self-hosted) host serves it itself.
 * @beta
 */
export function publicApiUrlFromServerUrl(serverUrl: string): string {
  const httpUrl = serverUrl.replace(/^ws(s?):\/\//, 'http$1://');
  let hostname: string | null = null;
  try {
    hostname = new URL(httpUrl).hostname;
  } catch {
    // Not a URL; fall through to using it as-is.
  }
  if (hostname?.endsWith('.staging.livekit.cloud')) {
    return STAGING_PUBLIC_API_URL;
  }
  if (hostname?.endsWith('.livekit.cloud')) {
    return PRODUCTION_PUBLIC_API_URL;
  }
  return httpUrl.replace(/\/+$/, '');
}

/** Protojson encodes a duration as decimal seconds with an `s` suffix. */
function durationFromSeconds(seconds: number): string {
  return `${seconds}s`;
}

/**
 * A client for a LiveKit project's agent threads (the LiveKit Cloud Public API thread service): list,
 * create, inspect, update and delete threads, and read a thread's chat items and tasks.
 *
 * It authenticates with a LiveKit access token carrying an `agentThread` grant, so it can run in the
 * browser with a token minted by the application's token server — never an API key and secret.
 *
 * Like `A2ATransport`, this is deliberately React-free.
 * @beta
 */
export class ThreadClient {
  private readonly baseUrl?: string;
  /** The server url and token of each request, fetched before it (so a refreshed token is used). */
  private readonly credentials: () => Promise<TokenSourceResponseObject>;
  private readonly requestTimeoutMilliseconds: number;

  /**
   * A client whose token comes from a configurable token source, fetched with the token options in
   * `options` (such as `participantIdentity`). The Public API and the default scope come from it.
   */
  constructor(tokenSource: TokenSourceConfigurable, options?: ThreadClientConfigurableOptions);
  /** A client whose token comes from a fixed token source. */
  constructor(tokenSource: TokenSourceFixed, options?: ThreadClientOptions);
  /** A client for a server url and a token (or a function returning the current one). */
  constructor(serverUrl: string, token: ThreadClientToken, options?: ThreadClientOptions);
  constructor(
    tokenSourceOrServerUrl: TokenSourceConfigurable | TokenSourceFixed | string,
    tokenOrOptions?: ThreadClientToken | ThreadClientConfigurableOptions,
    serverUrlOptions?: ThreadClientOptions,
  ) {
    let options: ThreadClientOptions;
    if (typeof tokenSourceOrServerUrl === 'string') {
      const token = tokenOrOptions as ThreadClientToken;
      options = serverUrlOptions ?? {};
      this.credentials = async () => ({
        serverUrl: tokenSourceOrServerUrl,
        participantToken: typeof token === 'function' ? await token() : token,
      });
    } else {
      // The client's own options are not token options: a token source refuses unknown ones.
      const { requestTimeoutMilliseconds, baseUrl, ...fetchOptions } =
        (tokenOrOptions as ThreadClientConfigurableOptions | undefined) ?? {};
      options = { requestTimeoutMilliseconds, baseUrl };
      this.credentials =
        tokenSourceOrServerUrl instanceof TokenSourceConfigurable
          ? () => tokenSourceOrServerUrl.fetch(fetchOptions)
          : () => tokenSourceOrServerUrl.fetch();
    }
    this.baseUrl = options.baseUrl?.replace(/\/+$/, '');
    this.requestTimeoutMilliseconds =
      options.requestTimeoutMilliseconds ?? DEFAULT_REQUEST_TIMEOUT_MILLISECONDS;
  }

  /** Fetch the credentials, wrapping a failure in a `CredentialsFailed` error. */
  private async fetchCredentials(): Promise<TokenSourceResponseObject> {
    try {
      return await this.credentials();
    } catch (err) {
      throw ThreadClientError.credentialsFailed(err);
    }
  }

  /** The scope a thread is created or listed in when none is given: the token's. */
  private async defaultScope(): Promise<string | undefined> {
    const { participantToken } = await this.fetchCredentials();
    const payload = decodeTokenPayload(participantToken) as ReturnType<
      typeof decodeTokenPayload
    > & { agentThread?: { scope?: string } };
    return payload.agentThread?.scope || payload.sub || undefined;
  }

  /** Creates a thread (and its database). */
  async create(
    createOptions: ThreadClientCreateOptions = {},
    options?: ThreadClientRequestOptions,
  ): Promise<AgentThread> {
    const body: Record<string, unknown> = {};
    const scope = createOptions.scope ?? (await this.defaultScope());
    if (scope) {
      body.scope = scope;
    }
    if (createOptions.attributes) {
      body.attributes = createOptions.attributes;
    }
    if (typeof createOptions.idleTtlSeconds !== 'undefined') {
      body.idleTtl = durationFromSeconds(createOptions.idleTtlSeconds);
    }
    const res = await this.request<{ thread?: AgentThreadWire }>('POST', '/threads', {
      body,
      signal: options?.signal,
    });
    return this.requireThread(res.thread);
  }

  async get(threadId: string, options?: ThreadClientRequestOptions): Promise<AgentThread> {
    const res = await this.request<{ thread?: AgentThreadWire }>(
      'GET',
      `/threads/${encodeURIComponent(threadId)}`,
      { signal: options?.signal },
    );
    return this.requireThread(res.thread);
  }

  /** One page of a scope's threads, newest first. */
  async list(
    listOptions: ThreadClientListOptions = {},
    options?: ThreadClientRequestOptions,
  ): Promise<ThreadClientPage<AgentThread>> {
    const scope = listOptions.scope ?? (await this.defaultScope());
    const res = await this.request<{ items?: Array<AgentThreadWire>; pageInfo?: PageInfo }>(
      'GET',
      '/threads',
      { query: { scope, ...pageQuery(listOptions) }, signal: options?.signal },
    );
    return {
      results: (res.items ?? []).map(toAgentThread),
      nextPageToken: nextPageToken(res.pageInfo),
    };
  }

  /** Every thread of a scope, newest first, following the pagination cursor. */
  async *listAll(
    listOptions: Omit<ThreadClientListOptions, 'pageToken'> = {},
    options?: ThreadClientRequestOptions,
  ): AsyncGenerator<AgentThread> {
    yield* this.paginate((pageToken) => this.list({ ...listOptions, pageToken }, options));
  }

  /** Merges attributes (an empty value deletes the key) and sets the idle TTL. */
  async update(
    threadId: string,
    updateOptions: ThreadClientUpdateOptions,
    options?: ThreadClientRequestOptions,
  ): Promise<AgentThread> {
    const body: Record<string, unknown> = {};
    if (updateOptions.attributes) {
      body.attributes = updateOptions.attributes;
    }
    if (typeof updateOptions.idleTtlSeconds !== 'undefined') {
      body.idleTtl = durationFromSeconds(updateOptions.idleTtlSeconds);
    }
    const res = await this.request<{ thread?: AgentThreadWire }>(
      'PATCH',
      `/threads/${encodeURIComponent(threadId)}`,
      { body, signal: options?.signal },
    );
    return this.requireThread(res.thread);
  }

  /** Deletes the thread and its database. */
  async delete(threadId: string, options?: ThreadClientRequestOptions): Promise<void> {
    await this.request('DELETE', `/threads/${encodeURIComponent(threadId)}`, {
      signal: options?.signal,
    });
  }

  /** One page of a thread's chat items, oldest first unless `sortOrder` says otherwise. */
  async items(
    threadId: string,
    itemsOptions: ThreadClientItemsOptions = {},
    options?: ThreadClientRequestOptions,
  ): Promise<ThreadClientPage<AgentThreadItem>> {
    const query: Record<string, string | undefined> = { ...pageQuery(itemsOptions) };
    if (itemsOptions.agent) {
      query.agent = itemsOptions.agent;
    }
    if (itemsOptions.sortOrder) {
      query.sortOrder = itemsOptions.sortOrder === 'desc' ? 'SORT_ORDER_DESC' : 'SORT_ORDER_ASC';
    }
    const res = await this.request<{ items?: Array<AgentThreadItem>; pageInfo?: PageInfo }>(
      'GET',
      `/threads/${encodeURIComponent(threadId)}/items`,
      { query, signal: options?.signal },
    );
    return { results: res.items ?? [], nextPageToken: nextPageToken(res.pageInfo) };
  }

  /** Every chat item of a thread, following the pagination cursor. */
  async *itemsAll(
    threadId: string,
    itemsOptions: Omit<ThreadClientItemsOptions, 'pageToken'> = {},
    options?: ThreadClientRequestOptions,
  ): AsyncGenerator<AgentThreadItem> {
    yield* this.paginate((pageToken) =>
      this.items(threadId, { ...itemsOptions, pageToken }, options),
    );
  }

  /** One page of a thread's background tasks, oldest first. */
  async tasks(
    threadId: string,
    tasksOptions: ThreadClientTasksOptions = {},
    options?: ThreadClientRequestOptions,
  ): Promise<ThreadClientPage<AgentTask>> {
    const query: Record<string, string | undefined> = { ...pageQuery(tasksOptions) };
    if (tasksOptions.status) {
      query.status = tasksOptions.status;
    }
    const res = await this.request<{ items?: Array<AgentTask>; pageInfo?: PageInfo }>(
      'GET',
      `/threads/${encodeURIComponent(threadId)}/tasks`,
      { query, signal: options?.signal },
    );
    return { results: res.items ?? [], nextPageToken: nextPageToken(res.pageInfo) };
  }

  private requireThread(thread: AgentThreadWire | undefined): AgentThread {
    if (!thread) {
      throw new ThreadClientError(
        0,
        ThreadClientErrorReason.Internal,
        'ThreadClient: response did not include a thread',
      );
    }
    return toAgentThread(thread);
  }

  private async *paginate<T>(
    fetchPage: (pageToken: string | undefined) => Promise<ThreadClientPage<T>>,
  ): AsyncGenerator<T> {
    let pageToken: string | undefined;
    do {
      const page = await fetchPage(pageToken);
      yield* page.results;
      pageToken = page.nextPageToken ?? undefined;
    } while (pageToken);
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    options: {
      query?: Record<string, string | undefined>;
      body?: unknown;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const abortedError = () =>
      new ThreadClientError(
        0,
        ThreadClientErrorReason.Aborted,
        `ThreadClient: ${method} ${path} was aborted`,
      );
    // An already-aborted signal never fires `abort`, so check it before doing anything.
    if (options.signal?.aborted) {
      throw abortedError();
    }
    // Fetching credentials can take a round trip (or hang); an abort meanwhile ends the request.
    const { serverUrl, participantToken: token } = await untilAborted(
      this.fetchCredentials(),
      options.signal,
      abortedError,
    );
    const baseUrl = this.baseUrl ?? publicApiUrlFromServerUrl(serverUrl);
    const url = new URL(`${baseUrl}/v0/projects/${PROJECT}${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (typeof value !== 'undefined' && value !== '') {
        url.searchParams.set(key, value);
      }
    }

    // Abort on either the per-request timeout or the caller's signal.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMilliseconds);
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort);

    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (typeof options.body !== 'undefined') {
      headers['Content-Type'] = 'application/json';
    }

    // A failure while the timeout or the caller's signal is aborting the request is reported as that,
    // whichever step it interrupted; anything else is wrapped in the step's own reason.
    const requestError = (err: unknown, status: number, reason: ThreadClientErrorReason) => {
      if (options.signal?.aborted) {
        return abortedError();
      }
      if (controller.signal.aborted) {
        return new ThreadClientError(
          status,
          ThreadClientErrorReason.DeadlineExceeded,
          `ThreadClient: ${method} ${path} timed out after ${this.requestTimeoutMilliseconds}ms`,
        );
      }
      const detail = err instanceof Error ? err.message : String(err);
      return new ThreadClientError(status, reason, `ThreadClient: ${method} ${path}: ${detail}`, {
        cause: err,
      });
    };

    // The timeout and the caller's signal stay armed until the body is read too: `fetch` resolves as
    // soon as the headers arrive, and a body that stalls must still time out or be abortable.
    try {
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method,
          headers,
          body: typeof options.body !== 'undefined' ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });
      } catch (err) {
        throw requestError(err, 0, ThreadClientErrorReason.FetchFailed);
      }

      let text: string;
      let parsed: T | undefined;
      try {
        text = await response.text();
        if (response.ok) {
          parsed = (text ? JSON.parse(text) : {}) as T;
        }
      } catch (err) {
        throw requestError(err, response.status, ThreadClientErrorReason.BodyParseFailed);
      }

      if (!response.ok) {
        throw errorFromResponse(response.status, text);
      }
      return parsed as T;
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}

type PageInfo = Schemas['livekit.publicapi.common.v1.PageInfo'];

function pageQuery(options: ThreadClientPageOptions): Record<string, string | undefined> {
  return {
    'page.cursor': options.pageToken,
    'page.pageSize':
      typeof options.limit !== 'undefined' && options.limit > 0 ? String(options.limit) : undefined,
  };
}

function nextPageToken(pageInfo: PageInfo | undefined): string | null {
  return pageInfo?.nextCursor ? pageInfo.nextCursor : null;
}

/** Map an error response (`{ code, message }`, where `code` is a gRPC code number or name). */
function errorFromResponse(status: number, text: string): ThreadClientError {
  let reason: ThreadClientErrorReason | null = null;
  let message = text;
  let body: { code?: unknown; message?: unknown } | undefined;
  try {
    body = JSON.parse(text) as { code?: unknown; message?: unknown };
  } catch {
    // Not JSON; keep the raw text as the message.
  }
  if (body) {
    const grpcCode = typeof body.code === 'string' ? GRPC_CODE_BY_NAME[body.code] : body.code;
    if (typeof grpcCode === 'number') {
      reason = REASON_BY_GRPC_CODE[grpcCode] ?? null;
    }
    if (typeof body.message === 'string' && body.message.length > 0) {
      message = body.message;
    }
  }
  return new ThreadClientError(status, reason ?? codeFromHttpStatus(status), message);
}

/** An RFC3339 timestamp as epoch ms, or 0 when absent or unparseable. */
function epochMilliseconds(timestamp: string | undefined): number {
  const parsed = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** The {@link ThreadMessageRole} for an A2A chat role (unknown roles fall back to the agent). */
function roleFromChatRole(role: AgentChatRole | undefined): ThreadMessageRole {
  switch (role) {
    case 'USER':
      return 'user';
    case 'SYSTEM':
      return 'system';
    case 'DEVELOPER':
      return 'developer';
    case 'ASSISTANT':
    default:
      return 'assistant';
  }
}

/**
 * Map a thread chat item onto a {@link ThreadMessage}: text messages (from any role, including system
 * and developer instructions) become `text` messages, and every other item kind maps to its own
 * variant. Returns null only for an item that carries no known kind.
 * @beta
 */
export function threadItemToThreadMessage(item: AgentThreadItem): ThreadMessage | null {
  const chatItem = item.item;
  // Items without an inner id fall back to their position in the partition's history.
  const fallbackId = `${item.messageId ?? ''}-${item.seq ?? ''}`;
  // Fields shared by every variant: the history position and the partition it was written in.
  const common: { seq?: number | string; partition?: string } = {};
  if (typeof item.seq !== 'undefined') {
    common.seq = item.seq;
  }
  if (item.agent) {
    common.partition = item.agent;
  }

  if (chatItem?.message) {
    const message = chatItem.message;
    return {
      type: 'text',
      id: message.id || fallbackId,
      ...common,
      timestamp: epochMilliseconds(message.createdAt),
      role: roleFromChatRole(message.role),
      text: (message.content ?? []).map((content) => content.text ?? '').join(''),
      modality: 'text',
      status: 'complete',
      ...(message.extra ? { metadata: message.extra } : {}),
    };
  }

  if (chatItem?.functionCall) {
    const call = chatItem.functionCall;
    return {
      type: 'toolCall',
      id: call.id || fallbackId,
      ...common,
      timestamp: epochMilliseconds(call.createdAt),
      role: 'assistant',
      callId: call.callId ?? '',
      name: call.name ?? '',
      arguments: call.arguments ?? '',
    };
  }

  if (chatItem?.functionCallOutput) {
    const output = chatItem.functionCallOutput;
    return {
      type: 'toolOutput',
      id: output.id || fallbackId,
      ...common,
      timestamp: epochMilliseconds(output.createdAt),
      role: 'assistant',
      callId: output.callId ?? '',
      name: output.name ?? '',
      output: output.output ?? '',
      isError: output.isError ?? false,
    };
  }

  if (chatItem?.agentHandoff) {
    const handoff = chatItem.agentHandoff;
    return {
      type: 'handoff',
      id: handoff.id || fallbackId,
      ...common,
      timestamp: epochMilliseconds(handoff.createdAt),
      role: 'assistant',
      fromAgentId: handoff.oldAgentId ?? null,
      toAgentId: handoff.newAgentId ?? '',
    };
  }

  if (chatItem?.agentConfigUpdate) {
    const update = chatItem.agentConfigUpdate;
    return {
      type: 'configUpdate',
      id: update.id || fallbackId,
      ...common,
      timestamp: epochMilliseconds(update.createdAt),
      role: 'assistant',
      instructions: update.instructions ?? null,
      toolsAdded: update.toolsAdded ?? [],
      toolsRemoved: update.toolsRemoved ?? [],
    };
  }

  return null;
}
