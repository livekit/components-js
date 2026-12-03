import { describe, test, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { TextStreamStatus, type TextStreamData } from '@livekit/components-core';

import { useThread } from './useThread';
import { useSession } from './useSession';
import { useThreadMessages } from './useThreadMessages';
import { configurableSource } from './test-utils';

// The call's transcriptions, as `useTranscriptions` would report them.
let transcriptions: Array<TextStreamData> = [];
vi.mock('./useTranscriptions', () => ({
  useTranscriptions: () => transcriptions,
}));

/**
 * One update of a transcription segment. Every interim and final result of a segment arrives as its
 * own text stream sharing `lk.segment_id`; `useTranscriptions` merges them into one entry whose
 * `streamInfo` is the latest stream's. The local participant of a never-connected room has an empty
 * identity, so `identity: ''` reads as the user's own speech.
 */
function update(segmentId: string, streamId: string, text: string, final = false): TextStreamData {
  return {
    text,
    status: TextStreamStatus.Complete,
    participantInfo: { identity: '' },
    streamInfo: {
      id: streamId,
      topic: 'lk.transcription',
      timestamp: 1,
      mimeType: 'text/plain',
      attributes: { 'lk.segment_id': segmentId, 'lk.transcription_final': String(final) },
    },
  } as TextStreamData;
}

describe('useSessionCall transcription bridge', () => {
  test("a segment's interim and final results become one message", async () => {
    const source = configurableSource();
    const { result, rerender } = renderHook(() => {
      const thread = useThread(source, {});
      useSession(thread);
      return useThreadMessages(thread);
    });
    await act(async () => {}); // flush the thread's eager token decode

    for (const next of [
      update('SG_1', 'TS_a', 'What time'),
      update('SG_1', 'TS_b', 'What time is it?'),
      update('SG_1', 'TS_c', 'What time is it?', true),
    ]) {
      transcriptions = [next];
      rerender();
    }

    await waitFor(() =>
      expect(result.current.messages.map((m) => ('text' in m ? m.text : null))).toEqual([
        'What time is it?',
      ]),
    );
    expect(result.current.messages[0]).toMatchObject({
      type: 'text',
      modality: 'voice',
      id: 'SG_1',
      role: 'user',
    });

    // A new segment is a new message.
    transcriptions = [
      update('SG_1', 'TS_c', 'What time is it?', true),
      update('SG_2', 'TS_d', 'I am in New Zealand.'),
    ];
    rerender();
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
  });
});
