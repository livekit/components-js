import { describe, test, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useThread } from './useThread';
import { useThreadMessages } from './useThreadMessages';
import { useAgent } from './useAgent';
import { fixedSource } from './test-utils';

const TEXT_BASE_URL = 'https://p.livekit.cloud/agents/a/dev/chat';

/** One SSE frame of a `message/stream` response. */
const frame = (result: unknown) => `data: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n`;

const statusUpdate = (state: string, text?: string) =>
  frame({
    statusUpdate: {
      taskId: 'T1',
      contextId: 'AT_1',
      status: {
        state,
        ...(text && {
          message: { messageId: `msg_${state}`, role: 'ROLE_AGENT', parts: [{ text }] },
        }),
      },
    },
  });

/** Stand in for the agent: each `message/stream` opens a stream the test writes to. */
function mockAgent() {
  const encoder = new TextEncoder();
  const agent = {
    push: undefined as undefined | ((data: string) => void),
    end: undefined as undefined | (() => void),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (body?.method === 'message/stream') {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            agent.push = (data) => controller.enqueue(encoder.encode(data));
            agent.end = () => controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], pageInfo: { nextCursor: '' } }), {
        status: 200,
      });
    }),
  );
  return agent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAgent taskStatus', () => {
  test('holds what the agent says it is doing while it works, and never adds it to messages', async () => {
    const agent = mockAgent();
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { textBaseUrl: TEXT_BASE_URL });
      return { chat: useThreadMessages(thread), agent: useAgent(thread) };
    });
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));

    let sent!: Promise<unknown>;
    act(() => {
      sent = result.current.chat.send('Do you have a free appointment tomorrow?');
    });
    await waitFor(() => expect(agent.push).toBeDefined());

    await act(async () => agent.push!(statusUpdate('TASK_STATE_WORKING')));
    await waitFor(() => expect(result.current.agent.state).toBe('task-working'));
    const working = () => {
      const current = result.current.agent;
      return current.state === 'task-working' ? current.taskStatus : 'not working';
    };
    expect(working()).toBeNull();

    await act(async () =>
      agent.push!(statusUpdate('TASK_STATE_WORKING', 'Checking the calendar.')),
    );
    await waitFor(() => expect(working()).toBe('Checking the calendar.'));

    // The answer starts: the status no longer applies.
    await act(async () =>
      agent.push!(
        frame({
          artifactUpdate: {
            taskId: 'T1',
            contextId: 'AT_1',
            artifact: { artifactId: 'a1', name: 'answer', parts: [{ text: 'Nothing tomorrow.' }] },
            append: false,
            lastChunk: true,
          },
        }),
      ),
    );
    await waitFor(() => expect(working()).toBeNull());

    await act(async () => {
      agent.push!(statusUpdate('TASK_STATE_COMPLETED'));
      agent.end!();
    });
    await act(() => sent);

    expect(result.current.agent.state).toBe('idle');
    // Every state has the field, so it can be destructured; it's only set while working.
    const { taskStatus } = result.current.agent;
    expect(taskStatus).toBeUndefined();
    expect(result.current.chat.messages.map((m) => ('message' in m ? m.message : null))).toEqual([
      'Do you have a free appointment tomorrow?',
      'Nothing tomorrow.',
    ]);
  });
});
