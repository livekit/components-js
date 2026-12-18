---
'@livekit/components-react': patch
---

`useSession().start()` is now all-or-nothing: if connecting, publishing a track (for example, a denied microphone permission) or the agent connecting fails, it disconnects the room and rejects, instead of leaving a half-connected session. It also no longer waits forever when the agent never joins or the room disconnects first: it rejects with the reason, or with a `DOMException` named `AbortError` if `end()` was called.

`useSession().waitUntilConnected()` takes a new optional second argument, `{ rejectOnDisconnect: true }`, which makes it reject if the room is disconnected when the wait starts or disconnects while waiting. It is off by default, so existing callers are unaffected.
