---
'@livekit/agents-ui': minor
---

`AgentControlBar` has a `showControlsBeforeCall` prop for `chatMode="always"`. It shows the microphone,
camera, and screen share buttons before a call too, so people can choose what's on when it starts, such
as to start muted. Nothing asks for permission until the call starts.
