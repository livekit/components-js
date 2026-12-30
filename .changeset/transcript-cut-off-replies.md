---
'@livekit/agents-ui': minor
---

`AgentChatTranscript` marks a reply that was cut off, such as when the agent leaves partway through, and tells screen readers. `labels.replyCutOff` changes the text. It needs a version of `@livekit/components-react` that gives messages a `status`; with earlier ones, nothing changes.
