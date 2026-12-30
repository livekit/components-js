---
'@livekit/agents-ui': minor
---

`AgentControlBar` uses the same colors with every `variant`: solid red for End call, pale red for a
microphone or camera that's off, and blue for screen share and chat while they're on.

- Every other button is gray, or bordered with `variant="outline"`.
- With `livekit`, End call is solid red instead of pale red.
- Screen share keeps the same icon when it's off, instead of a crossed-out one.
- Icons are at full strength whether a button is on or off, and only fade when it's disabled.
- The End call button's text is in sentence case, except with `livekit`, where it stays uppercase.
- `AgentTrackControl` and `AgentTrackToggle` have the same styles on their own.
