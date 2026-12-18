---
'@livekit/components-react': patch
---

`useAgent().waitUntilConnected()` and `useAgent().waitUntilCouldBeListening()` now reject instead of waiting forever when the agent fails (for example, it doesn't join before the connect timeout) or the room disconnects while they wait. On failure, the error message is the agent's failure reasons. A wait started while the agent is already `'failed'` or `'disconnected'` keeps waiting for the next connection, as before. This is a behaviour change for callers that were awaiting these waits: they now see a rejection where they used to hang.

The `AgentEvent.StateChanged` event also passes the failure reasons as a second argument when the new state is `'failed'`, and `null` otherwise.
