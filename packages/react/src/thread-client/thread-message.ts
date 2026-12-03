/**
 * The message type for an agent thread (`useThreadMessages().messages`): an A2A-native, discriminated
 * union, purpose-built for the thread hooks. Unlike the legacy `ReceivedMessage` (which spans the
 * data-channel chat and voice-transcription eras), every variant here is discriminated on `type`, and a
 * voice transcript is just a text message (`modality: 'voice'`), not a separate kind.
 */

/** Who produced a thread message, as the A2A/chat role. `system` and `developer` are the agent's
 * instruction messages — hide both to drop instructions from a view. @beta */
export type ThreadMessageRole = 'user' | 'assistant' | 'system' | 'developer';

/** Fields on every {@link ThreadMessage}, regardless of kind. */
type ThreadMessageCommon = {
  /** Stable id (the A2A message id, or a fallback built from the partition + seq). */
  id: string;
  /** Position in the partition's history, as an int64 (so it may arrive as a string). History items
   * carry it; live messages do not. */
  seq?: number | string;
  /** Epoch milliseconds. */
  timestamp: number;
  /** Who produced it (the A2A/chat role). */
  role: ThreadMessageRole;
  /** The agent entry point (`a2a_session` partition_key) that wrote it — i.e. which conversation it came
   * from. Lets you e.g. filter an owner-side message out of a customer view. */
  partition?: string;
  /** Flat A2A metadata not surfaced as a first-class field: the (explicitly unstable) escape hatch for
   * the long tail, so every scalar need not be modeled up front. */
  metadata?: Record<string, string>;
};

/**
 * A text message. A typed/streamed agent answer, a user's typed message, and a voice transcript are all
 * this kind — `modality` tells text apart from a transcript of speech, and `status` streams interim →
 * complete (or failed). @beta
 */
export type ThreadTextMessage = ThreadMessageCommon & {
  type: 'text';
  /** The message text. Grows while `status` is `streaming`. */
  text: string;
  /** How the text was produced: typed/streamed text, or a transcript of speech during a call. */
  modality: 'text' | 'voice';
} & ({ status: 'streaming' } | { status: 'complete' } | { status: 'failed'; error: Error });

/** A tool call the agent made. Pairs with its {@link ThreadToolOutputMessage} by `callId`. @beta */
export type ThreadToolCallMessage = ThreadMessageCommon & {
  type: 'toolCall';
  callId: string;
  name: string;
  /** The raw (JSON) argument string, as the model produced it. */
  arguments: string;
};

/** The result of a tool call, paired to the call by `callId`. @beta */
export type ThreadToolOutputMessage = ThreadMessageCommon & {
  type: 'toolOutput';
  callId: string;
  name: string;
  output: string;
  isError: boolean;
};

/** The conversation was handed from one agent to another. @beta */
export type ThreadHandoffMessage = ThreadMessageCommon & {
  type: 'handoff';
  /** The agent handing off, or null when the conversation starts with this handoff. */
  fromAgentId: string | null;
  toAgentId: string;
};

/** The agent's configuration changed mid-conversation (its instructions and/or tools). @beta */
export type ThreadConfigUpdateMessage = ThreadMessageCommon & {
  type: 'configUpdate';
  /** The new instructions, or null when they didn't change. */
  instructions: string | null;
  toolsAdded: Array<string>;
  toolsRemoved: Array<string>;
};

/** One choice offered by a {@link ThreadApprovalMessage}; respond by sending `value` against the task. @beta */
export type ThreadApprovalChoice = {
  /** The value to send back when this choice is picked. */
  value: string;
  /** The label to show (e.g. on a button). */
  label: string;
};

/**
 * The agent is asking for a decision. Respond with `send(choice.value, { taskId })` to reply to the
 * waiting task. @beta
 */
export type ThreadApprovalMessage = ThreadMessageCommon & {
  type: 'approval';
  /** A human-readable description of what is being approved. */
  summary: string;
  choices: Array<ThreadApprovalChoice>;
  /** The A2A task awaiting the decision. */
  taskId: string;
};

/**
 * Any message in an agent thread, discriminated on `type`. Switch on `type` to render each kind; a
 * voice transcript is a `text` message with `modality: 'voice'`.
 * @beta
 */
export type ThreadMessage =
  | ThreadTextMessage
  | ThreadToolCallMessage
  | ThreadToolOutputMessage
  | ThreadHandoffMessage
  | ThreadConfigUpdateMessage
  | ThreadApprovalMessage;
