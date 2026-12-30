---
'@livekit/agents-ui': minor
---

`AgentControlBar` now says why the microphone or camera couldn't start, with a badge, a tooltip that opens after a press, and a screen reader announcement. Its toggles keep focus and show a spinner while a track starts. Pass `error` to `AgentTrackToggle` or `AgentTrackControl` to show your own. With no device, `AgentTrackControl` keeps its toggle focusable and says so, and `describeMediaError` describes a `NotFoundError`.
