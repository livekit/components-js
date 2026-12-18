---
'@livekit/components-react': patch
---

`useSession().start()` is now all-or-nothing: if connecting, publishing a track (for example, a denied microphone permission) or the agent connecting fails, it disconnects the room and rejects, instead of leaving a half-connected session. It also no longer waits forever when the agent never joins or the room disconnects first: it rejects with the agent's failure reasons, with a `DOMException` named `AbortError` if `end()` was called, or with an error if the room disconnected on its own.
