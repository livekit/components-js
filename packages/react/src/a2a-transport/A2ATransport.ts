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

