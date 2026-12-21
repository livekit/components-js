import { TokenSource, type TokenSourceConfigurable, type TokenSourceFixed } from 'livekit-client';

// Shared test helpers for the thread hooks. Not part of the built library — nothing in `index.ts`
// imports it, so Vite tree-shakes it out of the bundle (it is still type-checked by tsc).

/** @internal */
export const SERVER_URL = 'wss://my-app.livekit.cloud';

/** Base64url-encode a JSON value with no padding (browser- and node-safe). */
function base64urlJson(value: unknown): string {
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(value))));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * A minimal, unsigned JWT whose `roomConfig` claim carries one agent dispatch (agent `my-agent`,
 * deployment `dev`) naming `threadId` (omit `threadId` for a token that names no thread), and
 * optionally a `sub` (the identity). `decodeTokenPayload`
 * decodes via jose's `decodeJwt`, which does not verify the signature, so a dummy signature is enough.
 * @internal
 */
export function fakeToken({ threadId, sub }: { threadId?: string; sub?: string } = {}): string {
  const header = base64urlJson({ alg: 'none', typ: 'JWT' });
  const payload = base64urlJson({
    ...(sub ? { sub } : {}),
    roomConfig: {
      agents: [{ agentName: 'my-agent', deployment: 'dev', ...(threadId && { threadId }) }],
    },
  });
  return `${header}.${payload}.sig`;
}

/**
 * A fixed token source whose issued token names `threadId` (or no thread when omitted).
 * @internal
 */
export function fixedSource(threadId?: string): TokenSourceFixed {
  return TokenSource.literal({ serverUrl: SERVER_URL, participantToken: fakeToken({ threadId }) });
}

/**
 * A configurable token source whose issued token names `threadId` (or no thread when omitted).
 * @internal
 */
export function configurableSource(threadId?: string): TokenSourceConfigurable {
  return TokenSource.custom(async () => ({
    serverUrl: SERVER_URL,
    participantToken: fakeToken({ threadId }),
  }));
}

/**
 * A configurable token source whose issued token carries the given identity (`sub`) and no thread.
 * @internal
 */
export function identitySource(sub: string): TokenSourceConfigurable {
  return TokenSource.custom(async () => ({
    serverUrl: SERVER_URL,
    participantToken: fakeToken({ sub }),
  }));
}

/**
 * A configurable token source whose issued token names whatever `threadId` is in the fetch options —
 * i.e. it echoes the caller's requested thread, like a real endpoint that bakes `threadId` into the
 * minted token. Lets a test change the requested thread and observe the token (and thus the thread)
 * follow it.
 * @internal
 */
export function echoThreadSource(): TokenSourceConfigurable {
  return TokenSource.custom(async (options) => ({
    serverUrl: SERVER_URL,
    participantToken: fakeToken({ threadId: options.threadId }),
  }));
}
