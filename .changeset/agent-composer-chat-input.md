---
'@livekit/agents-ui': minor
---

On touch screens, Return in `AgentComposer` adds a new line instead of sending, and so does
Return in `AgentControlBar`'s chat input. `AgentComposerInput`'s `sendOnEnter` overrides this.
