---
'@livekit/agents-ui': minor
---

Red in `AgentControlBar` now only means End call or an error, with `variant="default"` and
`variant="outline"`. `livekit` looks the same.

- The microphone, camera, screen share, and chat buttons are no longer red when off. They're gray with
  `default`, and keep their borders with `outline`.
- Screen share is blue while you're sharing, and the chat button is blue while chat is open, as they
  already were with `livekit`.
- The End call button's text is in sentence case, except with `livekit`, where it stays uppercase.
- `AgentTrackControl` and `AgentTrackToggle` have a `ghost` variant, with no background whether the
  device is on or off. A device button and its menu share one, so they read as a pair.
