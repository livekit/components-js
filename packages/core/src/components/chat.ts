/* eslint-disable camelcase */
import type { Room, SendTextOptions } from 'livekit-client';
import { compareVersions, RoomEvent } from 'livekit-client';
import {
  BehaviorSubject,
  Subject,
  scan,
  map,
  takeUntil,
  from,
  filter,
  concatMap,
  mergeMap,
  finalize,
  of,
  tap,
} from 'rxjs';
import {
  DataTopic,
  LegacyDataTopic,
  sendMessage,
  setupDataMessageHandler,
} from '../observables/dataChannel';
import { log } from '../logger';
import { ChatMessage, ReceivedChatMessage, ReceivedMessageStatus } from '../messages/types';
import { Future } from '../helper/future';

/** @public */
export type { ChatMessage, ReceivedChatMessage };

export interface LegacyChatMessage extends ChatMessage {
  ignoreLegacy?: boolean;
}

// A type intersection rather than `interface extends`, because `ReceivedChatMessage`
// is now a discriminated union and an interface can only extend an object type.
export type LegacyReceivedChatMessage = ReceivedChatMessage & {
  ignoreLegacy?: boolean;
};

/**
 * @public
 * @deprecated the new chat API doesn't rely on encoders and decoders anymore and uses a dedicated chat API instead
 */
export type MessageEncoder = (message: LegacyChatMessage) => Uint8Array;
/**
 * @public
 * @deprecated the new chat API doesn't rely on encoders and decoders anymore and uses a dedicated chat API instead
 */
export type MessageDecoder = (message: Uint8Array) => LegacyReceivedChatMessage;
/** @public */
export type ChatOptions = {
  /**
   * When passed to React's `useChat`, memoize this function with `useCallback` or define it
   * outside the component. A new function reference on each render recreates chat setup
   * and resets message history, which can cause a render loop.
   * @deprecated the new chat API doesn't rely on encoders and decoders anymore and uses a dedicated chat API instead
   */
  messageEncoder?: (message: LegacyChatMessage) => Uint8Array;
  /**
   * When passed to React's `useChat`, memoize this function with `useCallback` or define it
   * outside the component. A new function reference on each render recreates chat setup
   * and resets message history, which can cause a render loop.
   * @deprecated the new chat API doesn't rely on encoders and decoders anymore and uses a dedicated chat API instead
   */
  messageDecoder?: (message: Uint8Array) => LegacyReceivedChatMessage;
  channelTopic?: string;
  /** @deprecated the new chat API doesn't rely on update topics anymore and uses a dedicated chat API instead */
  updateChannelTopic?: string;
};

type ChatTopicState = {
  messageSubject: Subject<ReceivedChatMessage>;
  onDestroyObservable: Subject<void>;
};

const topicSubjectMap: WeakMap<Room, Map<string, ChatTopicState>> = new WeakMap();
const streamIdToAttachments = new Map<
  string /* stream id */,
  Map<
    string /* attachment id */,
    Future<
      {
        fileName: string;
        mimeType: string;
        buffer: Array<Uint8Array>;
      },
      never
    >
  >
>();

function isIgnorableChatMessage(msg: ReceivedChatMessage | LegacyReceivedChatMessage) {
  return (msg as LegacyChatMessage).ignoreLegacy == true;
}

const decodeLegacyMsg = (message: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(message)) as
    LegacyReceivedChatMessage | Exclude<ReceivedChatMessage, 'type'>;

const encodeLegacyMsg = (message: LegacyChatMessage) =>
  new TextEncoder().encode(JSON.stringify(message));

export function setupChat(room: Room, options?: ChatOptions) {
  const serverSupportsDataStreams = () =>
    room.serverInfo?.edition === 1 ||
    (!!room.serverInfo?.version && compareVersions(room.serverInfo?.version, '1.8.2') > 0);

  const topic = options?.channelTopic ?? DataTopic.CHAT;
  const legacyTopic = options?.channelTopic ?? LegacyDataTopic.CHAT;

  const isFirstTopicForRoom = !topicSubjectMap.has(room);
  const topicMap = topicSubjectMap.get(room) ?? new Map<string, ChatTopicState>();
  const needsSetup = !topicMap.has(topic);
  const topicState = topicMap.get(topic) ?? {
    messageSubject: new Subject<ReceivedChatMessage>(),
    onDestroyObservable: new Subject<void>(),
  };
  const { messageSubject, onDestroyObservable } = topicState;
  topicMap.set(topic, topicState);
  topicSubjectMap.set(room, topicMap);

  if (isFirstTopicForRoom) {
    room.once(RoomEvent.Disconnected, () => {
      const topics = topicSubjectMap.get(room);
      topicSubjectMap.delete(room);
      topics?.forEach(({ messageSubject: subject, onDestroyObservable: onDestroy }, chatTopic) => {
        onDestroy.next();
        onDestroy.complete();
        subject.complete();
        room.unregisterTextStreamHandler(chatTopic);
        room.unregisterByteStreamHandler(chatTopic);
      });
    });
  }

  const finalMessageDecoder = options?.messageDecoder ?? decodeLegacyMsg;
  if (needsSetup) {
    room.registerTextStreamHandler(topic, async (reader, participantInfo) => {
      const { id, timestamp, attributes, attachedStreamIds } = reader.info;

      // Store a future for each attachment to be later resolved once the corresponding file data
      // stream completes.
      const attachments = new Map(
        (attachedStreamIds ?? []).map((id) => [
          id,
          new Future<{ fileName: string; mimeType: string; buffer: Array<Uint8Array> }, never>(),
        ]),
      );
      streamIdToAttachments.set(id, attachments);

      // The text received so far. Tracked separately from the emitted message
      // because, with attachments, `mergeMap` holds each chunk until an attachment
      // resolves — so if the stream fails first, the emitted message lags (or
      // doesn't exist yet) and its text would otherwise be lost.
      let receivedText: string | undefined;

      const streamObservable = from(reader).pipe(
        scan((acc: string, chunk: string) => {
          return acc + chunk;
        }),
        tap((text) => (receivedText = text)),
        mergeMap((chunk: string) => {
          if (attachments.size === 0) {
            return of({ chunk, attachedFiles: [] });
          } else {
            // Aggregate all attachments into memory and transform them into a list of files
            return from(attachments.values()).pipe(
              // `concatMap`, not `mergeMap`: `attachments` is built from `attachedStreamIds`, so it is
              // already in the sender's order, but `mergeMap` emits each promise as it RESOLVES — which
              // ordered `attachedFiles` by download completion (i.e. smallest file first). All the
              // promises are in flight either way; `concatMap` only sequences the emissions.
              concatMap((attachment) => from(attachment.promise)),
              scan(
                (acc, attachment) => [
                  ...acc,
                  // Preserve the MIME type: `new File(buffer, name)` leaves `File.type` empty, and
                  // consumers (including `ChatEntry`) test `file.type.startsWith('image/')`, which could
                  // never be true for a received attachment.
                  new File(attachment.buffer, attachment.fileName, { type: attachment.mimeType }),
                ],
                [] as Array<File>,
              ),
              map((attachedFiles) => ({ chunk, attachedFiles })),
            );
          }
        }),
        map(({ chunk, attachedFiles }) => {
          return {
            id,
            timestamp,
            message: chunk,
            from: room.getParticipantByIdentity(participantInfo.identity),
            type: 'chatMessage',
            attributes,
            attachedFiles,
            // editTimestamp: type === 'update' ? timestamp : undefined,
          } satisfies ReceivedChatMessage;
        }),
        finalize(() => streamIdToAttachments.delete(id)),
      );
      // Track the latest message so completion and failure can re-emit it with a
      // terminal status, the same way `setupTextStream` carries a stream's text
      // forward across its lifecycle.
      let lastMessage: ReceivedChatMessage | undefined;
      streamObservable.subscribe({
        next: (value) => {
          lastMessage = { ...value, status: ReceivedMessageStatus.Streaming };
          messageSubject.next(lastMessage);
        },
        // A clean close means the message is whole. Nothing was received for a
        // stream that completes with no chunks, so there is nothing to re-emit.
        complete: () => {
          if (lastMessage) {
            messageSubject.next({ ...lastMessage, status: ReceivedMessageStatus.Complete });
          }
        },
        // Surface the failure through the message — keeping whatever text and
        // attachments arrived — instead of letting RxJS rethrow it globally from a
        // timer as an uncaught exception. Every error is treated the same;
        // `finalize` has already cleaned up the stream's attachment-map entry. Like
        // `complete`, a message that never received any text is not emitted: it
        // would only render as an empty bubble.
        error: (error) => {
          if (typeof receivedText === 'undefined') return;
          const base =
            lastMessage ??
            ({
              id,
              timestamp,
              message: receivedText,
              from: room.getParticipantByIdentity(participantInfo.identity),
              type: 'chatMessage',
              attributes,
              attachedFiles: [],
            } satisfies ReceivedChatMessage);
          messageSubject.next({
            ...base,
            message: receivedText,
            status: ReceivedMessageStatus.Failed,
            error: error instanceof Error ? error : new Error(String(error)),
          });
        },
      });
    });
    // NOTE: Attachment byte streams are guaranteed to arrive after their parent text stream
    // has initialized the attachment map (per client SDK sending implementation)
    room.registerByteStreamHandler(topic, async (reader) => {
      const { id: attachmentStreamId } = reader.info;
      const foundStreamAttachmentPair = Array.from(streamIdToAttachments).find(([, attachments]) =>
        attachments.has(attachmentStreamId),
      );
      if (!foundStreamAttachmentPair) {
        return;
      }
      const streamId = foundStreamAttachmentPair[0];

      const bufferList = [];
      for await (const buffer of reader) {
        bufferList.push(buffer);
      }

      const attachment = streamIdToAttachments.get(streamId)?.get(attachmentStreamId);
      if (!attachment) {
        return;
      }

      attachment.resolve?.({
        fileName: reader.info.name,
        mimeType: reader.info.mimeType,
        buffer: bufferList,
      });
    });

    /** legacy chat protocol handling */
    const { messageObservable } = setupDataMessageHandler(room, [legacyTopic]);
    messageObservable
      .pipe(
        map((msg) => {
          const parsedMessage = finalMessageDecoder(msg.payload);
          if (isIgnorableChatMessage(parsedMessage)) {
            return undefined;
          }
          const newMessage: ReceivedChatMessage = {
            ...parsedMessage,
            type: 'chatMessage',
            from: msg.from,
            // A legacy data packet arrives in one piece, so it is always whole.
            status: ReceivedMessageStatus.Complete,
          };
          return newMessage;
        }),
        filter((msg) => !!msg),
        takeUntil(onDestroyObservable),
      )
      .subscribe(messageSubject);
  }

  /** Build up the message array over time. */
  const messagesObservable = messageSubject.pipe(
    scan<ReceivedChatMessage, ReceivedChatMessage[]>((acc, value) => {
      if (
        'id' in value &&
        acc.find((msg) => msg.from?.identity === value.from?.identity && msg.id === value.id)
      ) {
        const replaceIndex = acc.findIndex((msg) => msg.id === value.id);
        if (replaceIndex > -1) {
          const originalMsg = acc[replaceIndex];
          acc[replaceIndex] = {
            ...value,
            timestamp: originalMsg.timestamp,
            // Only a change to an already-finished message is an edit. While the
            // message is still streaming, each new chunk changes its text; and when
            // the stream ends it re-emits the message unchanged just to update
            // `status`. Neither should mark the message as edited.
            editTimestamp:
              originalMsg.status !== ReceivedMessageStatus.Streaming &&
              value.message !== originalMsg.message
                ? value.timestamp
                : originalMsg.editTimestamp,
          };
        }
        return [...acc];
      }
      return [...acc, value];
    }, []),
    takeUntil(onDestroyObservable),
  );

  const isSending$ = new BehaviorSubject<boolean>(false);
  let pendingSends = 0;
  const finalMessageEncoder = options?.messageEncoder ?? encodeLegacyMsg;

  const send = async (message: string, options?: SendTextOptions): Promise<ReceivedChatMessage> => {
    if (!options) {
      options = {};
    }
    options.topic ??= topic;
    pendingSends += 1;
    isSending$.next(true);

    try {
      const info = await room.localParticipant.sendText(message, options);

      const legacyChatMsg: LegacyChatMessage = {
        id: info.id,
        timestamp: Date.now(),
        message,
      };

      const chatMsg: ChatMessage = {
        ...legacyChatMsg,
        attachedFiles: options.attachments,
      };

      const receivedChatMsg: ReceivedChatMessage = {
        ...chatMsg,
        type: 'chatMessage',
        from: room.localParticipant,
        attributes: options.attributes,
        // `sendText` has resolved, so the local copy of the message is whole.
        status: ReceivedMessageStatus.Complete,
      };

      messageSubject.next(receivedChatMsg);

      const encodedLegacyMsg = finalMessageEncoder({
        ...legacyChatMsg,
        ignoreLegacy: serverSupportsDataStreams(),
      });

      try {
        await sendMessage(room.localParticipant, encodedLegacyMsg, {
          reliable: true,
          topic: legacyTopic,
          destinationIdentities: options.destinationIdentities,
        });
      } catch (error) {
        log.info('could not send message in legacy chat format', error);
      }

      return receivedChatMsg;
    } finally {
      pendingSends -= 1;
      isSending$.next(pendingSends > 0);
    }
  };

  return {
    messageObservable: messagesObservable,
    isSendingObservable: isSending$,
    send,
  };
}
