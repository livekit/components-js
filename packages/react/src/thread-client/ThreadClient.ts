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

