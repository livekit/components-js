import type { Participant, ChatMessage } from 'livekit-client';

/** @public */
export type { ChatMessage };

export type SentMessage = ChatMessage;

type ReceivedMessageWithType<Type extends string, Metadata extends object = object> = {
  id: string;
  timestamp: number;

  type: Type;

  from?: Participant;
  attributes?: Record<string, string>;
  /**
   * The partition of an agent thread the message is in: the `partition_key` of the agent's entry
   * point that wrote it. Set on a thread's messages (see `useThread`'s `partition` option); a message
   * from anywhere else has none.
   */
  partition?: string;
} & Metadata;

/**
 * The sender of a message, as a first-class discriminated field rather than a stringly-typed attribute.
 * `origin` is the discriminator (`user` / `agent` / `system`) and `role` is the matching chat role,
 * locked to it. `system` covers the system and developer instructions in an agent's chat context; filter
 * on `origin` to hide them. The last branch (`origin?: never`) keeps messages that predate this field
 * assignable, so adding it is backwards compatible.
 * @public
 */
export type MessageSender =
  | { origin: 'user'; role: 'user' }
  | { origin: 'agent'; role: 'assistant' }
  | { origin: 'system'; role: 'system' | 'developer' }
  | { origin?: never; role?: never };

/** @private */
type ReceivedChatMessageWithRequiredType = ReceivedMessageWithType<
  'chatMessage',
  ChatMessage & {
    from?: Participant;
    attributes?: Record<string, string>;
  }
>;

/**
 * Where a received message is in its delivery: still arriving, whole, or cut off.
 * Independent of how the message is carried, so locally sent and legacy messages
 * (which are always whole) carry it too.
 * @public
 */
export enum ReceivedMessageStatus {
  /** The message is still arriving. */
  Streaming = 'streaming',
  /** The message arrived whole. */
  Complete = 'complete',
  /** Receiving the message failed, so its content may be incomplete. */
  Failed = 'failed',
}

/** Fields shared by every {@link ReceivedChatMessage} variant, regardless of status. */
type ReceivedChatMessageCommon = Omit<ReceivedChatMessageWithRequiredType, 'type'> & {
  type?: 'chatMessage';
} & MessageSender;

/** A message still arriving. */
type ReceivedChatMessageStreaming = ReceivedChatMessageCommon & {
  status: ReceivedMessageStatus.Streaming;
};

/** A message that arrived whole. */
type ReceivedChatMessageComplete = ReceivedChatMessageCommon & {
  status: ReceivedMessageStatus.Complete;
};

/**
 * A message that failed to arrive whole — most commonly because the sender
 * disconnected partway through. Whatever text and attachments arrived before the
 * failure are kept.
 */
type ReceivedChatMessageFailed = ReceivedChatMessageCommon & {
  status: ReceivedMessageStatus.Failed;
  error: Error;
};

/**
 * A message carrying no status, so code that builds or reads a
 * {@link ReceivedChatMessage} without touching `status` keeps type-checking.
 */
type ReceivedChatMessageLegacy = ReceivedChatMessageCommon & { status?: never };

/**
 * @public
 * A received chat message, discriminated by its {@link ReceivedMessageStatus}:
 * `Streaming` while it arrives, `Complete` once it is whole, and `Failed` (with the
 * `error`) if receiving it failed. Messages built without a status carry none.
 */
export type ReceivedChatMessage =
  | ReceivedChatMessageStreaming
  | ReceivedChatMessageComplete
  | ReceivedChatMessageFailed
  | ReceivedChatMessageLegacy;

/**
 * A transcript message's {@link ReceivedMessageStatus} (and `error`, once failed).
 * Transcripts built without a status carry none.
 */
type TranscriptionStatusFields =
  | { status: ReceivedMessageStatus.Streaming }
  | { status: ReceivedMessageStatus.Complete }
  | { status: ReceivedMessageStatus.Failed; error: Error }
  | { status?: never };

export type ReceivedUserTranscriptionMessage = ReceivedMessageWithType<
  'userTranscript',
  {
    message: string;
  }
> &
  TranscriptionStatusFields &
  MessageSender;

export type ReceivedAgentTranscriptionMessage = ReceivedMessageWithType<
  'agentTranscript',
  {
    message: string;
  }
> &
  TranscriptionStatusFields &
  MessageSender;

/**
 * A tool call the agent made. `arguments` is the raw (JSON) argument string, as the model produced it.
 * @beta
 */
export type ReceivedFunctionCallMessage = ReceivedMessageWithType<
  'functionCall',
  {
    /** Pairs the call with its {@link ReceivedFunctionCallOutputMessage}. */
    callId: string;
    name: string;
    arguments: string;
  }
> &
  MessageSender;

/** The result of a tool call, paired to its {@link ReceivedFunctionCallMessage} by `callId`. @beta */
export type ReceivedFunctionCallOutputMessage = ReceivedMessageWithType<
  'functionCallOutput',
  {
    callId: string;
    name: string;
    output: string;
    isError: boolean;
  }
> &
  MessageSender;

/** The conversation was handed from one agent to another. @beta */
export type ReceivedAgentHandoffMessage = ReceivedMessageWithType<
  'agentHandoff',
  {
    /** The agent handing off, or null when the conversation starts with this handoff. */
    oldAgentId: string | null;
    newAgentId: string;
  }
> &
  MessageSender;

/** The agent's configuration changed mid-conversation (its instructions and/or tools). @beta */
export type ReceivedAgentConfigUpdateMessage = ReceivedMessageWithType<
  'agentConfigUpdate',
  {
    /** The new instructions, or null when they didn't change. */
    instructions: string | null;
    toolsAdded: Array<string>;
    toolsRemoved: Array<string>;
  }
> &
  MessageSender;

/**
 * Any message in a conversation, discriminated on `type`. Text (`chatMessage`, the default when `type`
 * is absent) and transcripts carry a `message` string; the other kinds are the rest of an agent's chat
 * context (tool calls and their output, handoffs, config updates).
 * @beta
 */
export type ReceivedMessage =
  | ReceivedUserTranscriptionMessage
  | ReceivedAgentTranscriptionMessage
  | ReceivedChatMessage
  | ReceivedFunctionCallMessage
  | ReceivedFunctionCallOutputMessage
  | ReceivedAgentHandoffMessage
  | ReceivedAgentConfigUpdateMessage;
// TODO: images? attachments? rpc?
