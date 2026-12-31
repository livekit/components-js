import { RoomEvent, type Room } from 'livekit-client';
import { describe, expect, it, vi } from 'vitest';
import { Future } from '../helper/future';
import { setupTextStream, TextStreamStatus, type TextStreamData } from './textStream';

/**
 * Minimal stand-in for `Room` that mirrors livekit-client's one-handler-per-topic
 * contract: registering the same topic twice throws.
 */
function createFakeRoom() {
  const handlers = new Map<string, (reader: unknown, participantInfo: unknown) => Promise<void>>();
  const disconnectListeners: Array<() => void> = [];

  const registerTextStreamHandler = vi.fn(
    (topic: string, handler: (reader: unknown, participantInfo: unknown) => Promise<void>) => {
      if (handlers.has(topic)) {
        throw new Error(`A text stream handler for topic "${topic}" has already been set.`);
      }
      handlers.set(topic, handler);
    },
  );
  const unregisterTextStreamHandler = vi.fn((topic: string) => {
    handlers.delete(topic);
  });

  const room = {
    registerTextStreamHandler,
    unregisterTextStreamHandler,
    on: (event: RoomEvent, listener: () => void) => {
      if (event === RoomEvent.Disconnected) disconnectListeners.push(listener);
      return room;
    },
  } as unknown as Room;

  return {
    room,
    registerTextStreamHandler,
    disconnect: () => disconnectListeners.forEach((listener) => listener()),
    push: (topic: string, reader: unknown, identity = 'agent') =>
      handlers.get(topic)?.(reader, { identity }),
  };
}

function fakeReader(id: string, chunks: string[]) {
  return {
    info: { id, attributes: {} },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}

function transcript(id: string, chunks: string[], final = false) {
  return {
    ...fakeReader(id, chunks),
    info: { id, attributes: { 'lk.segment_id': '1', 'lk.transcription_final': String(final) } },
  };
}

/** A reader that yields its chunks and then errors, mirroring a mid-stream disconnect. */
function failingReader(id: string, chunks: string[], error: Error) {
  return {
    info: { id, attributes: {} },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
      throw error;
    },
  };
}

/** `from(reader)` walks the async iterator, so emissions land a few microtasks later. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const TOPIC = 'lk.transcription';

describe('setupTextStream', () => {
  it('reuses one observable per room and topic across disconnect/reconnect', () => {
    const { room, registerTextStreamHandler, disconnect } = createFakeRoom();

    // A consumer subscribes while connected, then the room disconnects and
    // `useTextStream` drops the subscription.
    const first = setupTextStream(room, TOPIC);
    first.subscribe().unsubscribe();
    disconnect();
    registerTextStreamHandler.mockClear();

    // A consumer that mounts *while disconnected* must get the same observable.
    // Two observables for one topic both register it on reconnect, and the
    // second call throws `A text stream handler ... has already been set`.
    const second = setupTextStream(room, TOPIC);

    const subA = first.subscribe();
    const subB = second.subscribe();

    expect(registerTextStreamHandler).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);

    subA.unsubscribe();
    subB.unsubscribe();
  });

  it('caches per room instance, so a second room gets its own observable', () => {
    const a = createFakeRoom();
    const b = createFakeRoom();

    expect(setupTextStream(a.room, TOPIC)).not.toBe(setupTextStream(b.room, TOPIC));
  });

  it('starts each subscription window with an empty buffer', async () => {
    const { room, push } = createFakeRoom();

    const stream = setupTextStream(room, TOPIC);
    const before: number[] = [];
    const firstSub = stream.subscribe((streams) => before.push(streams.length));
    await push(TOPIC, fakeReader('stream-1', ['hello']));
    await flush();
    expect(before.at(-1)).toBe(1);
    firstSub.unsubscribe();

    // Reconnect: the buffer from the previous window must not leak into this one.
    const after: number[] = [];
    const secondSub = stream.subscribe((streams) => after.push(streams.length));
    await push(TOPIC, fakeReader('stream-2', ['world']));
    await flush();

    // The second window sees only its own stream — never the previous window's — so
    // every emission has length 1 (the stream emits once while streaming and again on
    // completion, both carrying the single stream).
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((length) => length === 1)).toBe(true);
    secondSub.unsubscribe();
  });

  it('reports streaming while chunks arrive, then complete when the reader finishes', async () => {
    const { room, push } = createFakeRoom();

    const stream = setupTextStream(room, TOPIC);
    const statuses: TextStreamData['status'][] = [];
    let latest: TextStreamData[] = [];
    const sub = stream.subscribe((streams) => {
      latest = streams;
      if (streams[0]) statuses.push(streams[0].status);
    });

    await push(TOPIC, fakeReader('stream-1', ['Hello ', 'world']));
    await flush();

    expect(statuses[0]).toBe(TextStreamStatus.Streaming);
    expect(statuses.at(-1)).toBe(TextStreamStatus.Complete);
    expect(latest).toHaveLength(1);
    expect(latest[0].text).toBe('Hello world');
    sub.unsubscribe();
  });

  it('marks a stream failed and keeps its accumulated text when the reader errors', async () => {
    const { room, push } = createFakeRoom();

    const stream = setupTextStream(room, TOPIC);
    let latest: TextStreamData[] = [];
    const sub = stream.subscribe((streams) => (latest = streams));

    // Without an error handler on the subscribe, RxJS rethrows this globally from a
    // timer (uncatchable); this test fails on the unfixed code with that uncaught error.
    const error = new Error(
      'Participant agent-x unexpectedly disconnected in the middle of sending data',
    );
    await push(TOPIC, failingReader('stream-1', ['Hello from ', 'the agent'], error));
    await flush();

    expect(latest).toHaveLength(1);
    expect(latest[0].text).toBe('Hello from the agent');
    expect(latest[0].status).toBe(TextStreamStatus.Failed);
    expect(latest[0].status === TextStreamStatus.Failed && latest[0].error).toBe(error);
    sub.unsubscribe();
  });

  it.each(['completes', 'fails'] as const)(
    'ignores an older segment reader that %s after a newer one has taken over',
    async (outcome) => {
      const { room, push } = createFakeRoom();
      const stream = setupTextStream(room, TOPIC);
      let latest: TextStreamData[] = [];
      const sub = stream.subscribe((streams) => (latest = streams));

      // Both readers carry the same segment id, so they share one entry. Each
      // yields a chunk, then waits until released.
      const segmentReader = (id: string, chunk: string, release: Future<void, never>) => ({
        info: { id, attributes: { 'lk.segment_id': 'segment-1' } },
        async *[Symbol.asyncIterator]() {
          yield chunk;
          await release.promise;
          if (outcome === 'fails' && id === 'older') throw 'not an Error';
        },
      });
      const releaseOlder = new Future<void, never>();
      const releaseNewer = new Future<void, never>();

      await push(TOPIC, segmentReader('older', 'hel', releaseOlder));
      await flush();
      await push(TOPIC, segmentReader('newer', 'hello', releaseNewer));
      await flush();

      // The older reader ends while the newer one is still streaming.
      releaseOlder.resolve?.();
      await flush();

      expect(latest).toHaveLength(1);
      expect(latest[0]).toMatchObject({
        status: TextStreamStatus.Streaming,
        text: 'hello',
        streamInfo: { id: 'newer' },
      });

      releaseNewer.resolve?.();
      await flush();
      expect(latest[0]).toMatchObject({ status: TextStreamStatus.Complete, text: 'hello' });
      sub.unsubscribe();
    },
  );

  it('routes a correction by segment even when the sender reuses an earlier stream id', async () => {
    const { room, push } = createFakeRoom();
    let latest: TextStreamData[] = [];
    const sub = setupTextStream(room, TOPIC).subscribe((entries) => (latest = entries));

    for (const [id, segment, text] of [
      ['a', 'one', 'Meet'],
      ['b', 'two', 'Monday'],
      ['a', 'two', 'Tuesday'],
    ]) {
      const reader = transcript(id, [text]);
      reader.info.attributes['lk.segment_id'] = segment;
      await push(TOPIC, reader);
      await flush();
    }

    expect(latest.map((entry) => entry.text)).toEqual(['Meet', 'Tuesday']);
    sub.unsubscribe();
  });

  it('can correct a segment id first reported when the earlier stream closes', async () => {
    const { room, push } = createFakeRoom();
    let latest: TextStreamData[] = [];
    const sub = setupTextStream(room, TOPIC).subscribe((entries) => (latest = entries));
    const attributes: Record<string, string> = {};
    await push(TOPIC, {
      info: { id: 'first', attributes },
      async *[Symbol.asyncIterator]() {
        yield 'Monday';
        attributes['lk.segment_id'] = '1';
      },
    });
    await flush();
    await push(TOPIC, transcript('second', ['Tuesday'], true));
    await flush();
    expect(latest.map((entry) => entry.text)).toEqual(['Tuesday']);
    sub.unsubscribe();
  });

  it('drops unfinished readers after the last subscriber leaves', async () => {
    const { room, push } = createFakeRoom();
    const stream = setupTextStream(room, TOPIC);
    const first = stream.subscribe();
    const release = new Future<void, never>();
    await push(TOPIC, {
      ...transcript('old', []),
      async *[Symbol.asyncIterator]() {
        await release.promise;
        yield 'old';
      },
    });
    await flush();
    first.unsubscribe();

    const after: string[][] = [];
    const second = stream.subscribe((entries) => after.push(entries.map((e) => e.text)));
    await push(TOPIC, fakeReader('new', ['new']));
    await flush();
    release.resolve?.();
    await flush();

    expect(after).toEqual([['new'], ['new']]);
    second.unsubscribe();
  });

  it.each(['b', 'a'])(
    'keeps separate senders for one segment id (second sender uses stream %s)',
    async (secondId) => {
      const { room, push } = createFakeRoom();
      let latest: TextStreamData[] = [];
      const sub = setupTextStream(room, TOPIC).subscribe((entries) => (latest = entries));

      await push(TOPIC, transcript('a', ['Monday']), 'alex');
      await flush();
      await push(TOPIC, transcript(secondId, ['Tuesday']), 'blair');
      await flush();
      await push(TOPIC, transcript('a2', ['Monday morning']), 'alex');
      await flush();

      expect(latest).toMatchObject([
        { participantInfo: { identity: 'alex' }, text: 'Monday morning' },
        { participantInfo: { identity: 'blair' }, text: 'Tuesday' },
      ]);
      sub.unsubscribe();
    },
  );

  it.each([
    { name: 'late first chunk', prefix: '', replacement: ['Book Tuesday'], owner: 'newer' },
    { name: 'late second chunk', prefix: 'Book ', replacement: ['Book Tuesday'], owner: 'newer' },
    { name: 'empty chunk', prefix: 'Book ', replacement: [''], owner: 'older' },
    { name: 'empty replacement', prefix: 'Book ', replacement: [], owner: 'older' },
  ])('keeps the right transcription reader ($name)', async ({ prefix, replacement, owner }) => {
    const { room, push } = createFakeRoom();
    let latest: TextStreamData[] = [];
    const sub = setupTextStream(room, TOPIC).subscribe((entries) => (latest = entries));
    const release = new Future<void, never>();
    await push(TOPIC, {
      ...transcript('older', []),
      async *[Symbol.asyncIterator]() {
        if (prefix) yield prefix;
        await release.promise;
        yield 'Monday';
      },
    });
    await flush();
    await push(TOPIC, transcript('newer', replacement, true));
    await flush();
    release.resolve?.();
    await flush();

    expect(latest).toMatchObject([
      {
        text: owner === 'newer' ? 'Book Tuesday' : 'Book Monday',
        status: TextStreamStatus.Complete,
        streamInfo: {
          id: owner,
          attributes: { 'lk.transcription_final': String(owner === 'newer') },
        },
      },
    ]);
    sub.unsubscribe();
  });

  it('does not let an empty reader complete a failed stream with the same id', async () => {
    const { room, push } = createFakeRoom();
    let latest: TextStreamData[] = [];
    const sub = setupTextStream(room, TOPIC).subscribe((entries) => (latest = entries));

    await push(TOPIC, failingReader('a', ['partial'], new Error('interrupted')));
    await flush();
    await push(TOPIC, fakeReader('a', []));
    await flush();

    expect(latest).toMatchObject([{ text: 'partial', status: TextStreamStatus.Failed }]);
    sub.unsubscribe();
  });

  it('wraps a non-Error read failure in an Error', async () => {
    const { room, push } = createFakeRoom();
    const stream = setupTextStream(room, TOPIC);
    let latest: TextStreamData[] = [];
    const sub = stream.subscribe((streams) => (latest = streams));

    await push(TOPIC, {
      info: { id: 'stream-1', attributes: {} },
      async *[Symbol.asyncIterator]() {
        yield 'partial';
        throw 'not an Error';
      },
    });
    await flush();

    expect(latest[0].status).toBe(TextStreamStatus.Failed);
    const { error } = latest[0] as Extract<TextStreamData, { status: TextStreamStatus.Failed }>;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('not an Error');
    sub.unsubscribe();
  });

  it('adds no entry for a stream that fails before emitting any chunk', async () => {
    const { room, push } = createFakeRoom();

    const stream = setupTextStream(room, TOPIC);
    let latest: TextStreamData[] = [];
    const sub = stream.subscribe((streams) => (latest = streams));

    // Without an error handler this would still rethrow globally, so this also
    // checks that an early failure is swallowed rather than surfaced as uncaught.
    const error = new Error('abnormal end before any data');
    await push(TOPIC, failingReader('stream-1', [], error));
    await flush();

    expect(latest).toEqual([]);
    sub.unsubscribe();
  });
});
