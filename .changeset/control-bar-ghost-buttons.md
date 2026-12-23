---
'@livekit/agents-ui': minor
---

`AgentControlBar` uses ghost buttons for the microphone, camera, screen share, and chat, with
`variant="default"` and `variant="outline"`. They're no longer red when off, so red only means End call
or an error. `outline` keeps its borders, and `livekit` looks the same.
