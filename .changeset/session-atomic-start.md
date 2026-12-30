---
'@livekit/components-react': patch
---

`useSession().start()` is now all-or-nothing: if connecting, publishing a track (for example, a denied microphone permission) or the agent connecting fails, it disconnects the room and rejects, instead of leaving a half-connected session. It also no longer waits forever when the agent never joins or the room disconnects first: it rejects with the reason, or with a `DOMException` named `AbortError` if `end()` was called.

`useSession().waitUntilConnected()` now rejects if the room disconnects while it waits, instead of waiting forever. This is a behaviour change for callers that were awaiting it. A wait started while the room is already disconnected still waits for it to connect, unless the new `{ rejectIfAlreadyDisconnected: true }` option (off by default) is passed, in which case it rejects straight away.
