import { Mutex } from 'livekit-client';

/**
 * One lock shared by every async thread operation (a thread list's page loads, a thread's send), so
 * they run one at a time, in the order they started. Without it, a list refresh that started just
 * before a send creates a new thread can return a snapshot from before that thread existed, and
 * replace the list with it after the new thread was added.
 *
 * A send holds it only until the agent has accepted the turn (the stream's first frame, which names
 * the thread), not for the whole response.
 *
 * @internal
 */
export const threadOperationLock = new Mutex();
