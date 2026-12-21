import * as React from 'react';
import { UseThreadReturn } from '../hooks/useThread';
import { ThreadContext } from '../context/thread-context';

/** @beta */
export type ThreadProviderProps = {
  thread: UseThreadReturn;
  children: React.ReactNode;
};

/**
 * The `ThreadProvider` component instantiates a ThreadContext from the return of useThread, so that
 * descendants can read the thread with `useThreadContext` / `useEnsureThread` instead of having it
 * passed down explicitly.
 * @beta
 */
export function ThreadProvider(props: ThreadProviderProps) {
  return <ThreadContext.Provider value={props.thread}>{props.children}</ThreadContext.Provider>;
}
