---
'@livekit/agents-ui': minor
---

Add `AgentComposerMicrophone`, which turns the session's microphone on so the agent can hear you.

- It shows a waveform. While it's on, it shows the microphone's level and an X that turns it off,
  which fills in on hover and focus, and the placeholder changes to "Listening…". It shows a
  spinner while the microphone starts, and a crossed-out waveform that says when access is blocked
  or there's no microphone.
- With `onSend`, pass `listening`, `onListeningChange`, `microphoneTrack`, `microphonePending`, and
  `microphoneError` to use it.
- Without `onSend`, it hides when the participant can't publish audio. With `pauseAgentAudio`, it
  starts and ends a call: the agent's audio is paused while it's off, so you only hear the agent
  during a call. It's off by default, so the agent stays audible as before.
- `icons` replaces its icons, and `labels` its text.
