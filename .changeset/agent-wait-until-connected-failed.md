---
'@livekit/components-react': patch
---

`useAgent().waitUntilConnected()` now rejects when the agent fails (for example, it doesn't join before the connect timeout), with the agent's failure reasons as the error message. The `AgentEvent.StateChanged` event also passes the failure reasons as a second argument when the new state is `'failed'`, and `null` otherwise.
