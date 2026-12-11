import {
  decodeTokenPayload,
  TokenSourceConfigurable,
  type TokenSourceFetchOptions,
  type TokenSourceFixed,
  type TokenSourceResponseObject,
} from 'livekit-client';

import type { ThreadMessage, ThreadMessageRole } from './thread-message';

/**
 * A thread (`AT_…`) as the LiveKit Cloud Public API returns it: the protojson form of
 * `livekit.agent.AgentThread.Thread`.
 * @beta
 */
export type AgentThread = {
  threadId: string;
  /** The scope the thread was created in (typically the user's identity). */
  scope?: string;
  attributes?: Record<string, string>;
  /** RFC3339 timestamp. */
  createdAt?: string;
  /** RFC3339 timestamp. */
  lastActive?: string;
  /** `lastActive + idleTtl`; once it passes, the thread and its database are deleted. RFC3339. */
  expiresAt?: string;
  /** A protojson duration, e.g. `"3600s"`. */
  idleTtl?: string;
  /** The thread's database (`DB_…`), created with the thread. */
  databaseId?: string;
};

/** @beta */
export type AgentChatRole = 'DEVELOPER' | 'SYSTEM' | 'USER' | 'ASSISTANT';

/** The protojson form of `livekit.agent.ChatMessage`. @beta */
export type AgentChatMessage = {
  id?: string;
  role?: AgentChatRole;
  /** Only text content exists today; other content kinds may be added later. */
  content?: Array<{ text?: string }>;
  interrupted?: boolean;
  transcriptConfidence?: number | null;
  extra?: Record<string, string>;
  /** RFC3339 timestamp. */
  createdAt?: string;
};

/**
 * One chat item: the protojson form of `livekit.agent.ChatContext.ChatItem`, a oneof keyed by the
 * variant's field name. Only the variant that is set is present.
 * @beta
 */
export type AgentChatItem = {
  message?: AgentChatMessage;
  functionCall?: {
    id?: string;
    callId?: string;
    name?: string;
    arguments?: string;
    createdAt?: string;
  };
  functionCallOutput?: {
    id?: string;
    callId?: string;
    name?: string;
    output?: string;
    isError?: boolean;
    createdAt?: string;
  };
  agentHandoff?: {
    id?: string;
    oldAgentId?: string | null;
    newAgentId?: string;
    createdAt?: string;
  };
  agentConfigUpdate?: {
    id?: string;
    instructions?: string | null;
    toolsAdded?: Array<string>;
    toolsRemoved?: Array<string>;
    createdAt?: string;
  };
};

/** One chat item of one agent in a thread (`livekit.agent.AgentThread.Item`). @beta */
export type AgentThreadItem = {
  /** The partition the item is in: the `partition_key` of the entry point that wrote it. */
  agent?: string;
  /** Position in the partition's history (an int64, so it may arrive as a string). */
  seq?: number | string;
  /** The A2A message the item came from. */
  messageId?: string;
  item?: AgentChatItem;
};

/** @beta */
export type AgentTaskStatus = 'UNSPECIFIED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELED';

/** A thread's background task (`livekit.agent.AgentTask.Task`). @beta */
export type AgentTask = {
  taskId: string;
  threadId?: string;
  /** The task's name, as the agent defines it. */
  name?: string;
  status?: AgentTaskStatus;
  /** RFC3339 timestamp. */
  updatedAt?: string;
};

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

/** gRPC status names on the wire (snake_case), indexed by code — used to parse a string `code`. */
const GRPC_CODE_NAMES = [
  'ok',
  'canceled',
  'unknown',
  'invalid_argument',
  'deadline_exceeded',
  'not_found',
  'already_exists',
  'permission_denied',
  'resource_exhausted',
  'failed_precondition',
  'aborted',
  'out_of_range',
  'unimplemented',
  'internal',
  'unavailable',
  'data_loss',
  'unauthenticated',
] as const;

/**
 * gRPC status codes by their canonical numeric value. A {@link ThreadClientError}'s `reason`; its
 * `reasonName` is the matching key (e.g. `PermissionDenied`), following livekit-client's
 * reasoned-error convention.
 */
export enum ThreadClientErrorReason {
  Ok = 0,
  Canceled = 1,
  Unknown = 2,
  InvalidArgument = 3,
  DeadlineExceeded = 4,
  NotFound = 5,
  AlreadyExists = 6,
  PermissionDenied = 7,
  ResourceExhausted = 8,
  FailedPrecondition = 9,
  Aborted = 10,
  OutOfRange = 11,
  Unimplemented = 12,
  Internal = 13,
  Unavailable = 14,
  DataLoss = 15,
  Unauthenticated = 16,
}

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

  constructor(status: number, reason: ThreadClientErrorReason, message: string) {
    super(message);
    this.name = 'ThreadClientError';
    this.status = status;
    this.reason = reason;
    this.reasonName = ThreadClientErrorReason[reason];
  }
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
    if (typeof body.code === 'number' && typeof ThreadClientErrorReason[body.code] === 'string') {
      reason = body.code as ThreadClientErrorReason;
    } else if (typeof body.code === 'string' && body.code.length > 0) {
      const idx = GRPC_CODE_NAMES.indexOf(body.code as (typeof GRPC_CODE_NAMES)[number]);
      if (idx >= 0) {
        reason = idx as ThreadClientErrorReason;
      }
    }
    if (typeof body.message === 'string' && body.message.length > 0) {
      message = body.message;
    }
  }
  return new ThreadClientError(status, reason ?? codeFromHttpStatus(status), message);
}

