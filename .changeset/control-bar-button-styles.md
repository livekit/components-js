---
'@livekit/agents-ui': minor
---

Red in `AgentControlBar` now only means End call or an error, with `variant="default"` and
`variant="outline"`. `livekit` looks the same.

- The microphone, camera, screen share, and chat buttons are no longer red when off. They're gray with
  `default`, and keep their borders with `outline`.
- The microphone, camera, and screen share are blue while they're on, and the chat button is blue
  while chat is open. Screen share and chat already were with `livekit`.
- The End call button's text is in sentence case, except with `livekit`, where it stays uppercase.
- `AgentTrackControl` and `AgentTrackToggle` have the same gray and bordered styles on their own, so
  they're no longer red when off either.
