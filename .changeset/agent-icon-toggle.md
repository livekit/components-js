---
'@livekit/agents-ui': minor
---

Add `AgentIconToggle`, an icon toggle whose tooltip says what went wrong and opens on touch screens, with a `describeMediaError` helper. `AgentTrackToggle` and the control bar's transcript toggle use it, and `AgentTrackToggle` ignores presses while pending. `AgentTrackControl` keeps its toggle focusable when there are no devices, so it can still show an error.
