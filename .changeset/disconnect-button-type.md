---
'@livekit/agents-ui': patch
---

`AgentDisconnectButton` no longer submits the form it's in. Inside `AgentComposer`, ending a call also
sent the message being typed.
