---
'@livekit/agents-ui': patch
---

Read `AgentControlBar`'s connection state from the session in `SessionProvider` when `isConnected` isn't passed, so End call works without the prop. Passing `isConnected` still overrides it.
