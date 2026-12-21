---
'@livekit/agents-ui': minor
---

Add `AgentComposerMicrophone`, which turns the session's microphone on so the agent can hear you.

- It shows a waveform. While it's on, it fills in with a stop icon that turns it off, and the
  placeholder changes to "Listening…". It shows a spinner while the microphone starts, and a
  crossed-out waveform when access is blocked or the microphone is unavailable, with a tooltip that
  says what to do.
- With `onSend`, pass `listening`, `onListeningChange`, `microphonePending`, and `microphoneError`
  to use it.
- Without `onSend`, it hides when the participant can't publish audio. With `pauseAgentAudio`, it
  starts and ends a call: the agent's audio is paused while it's off, so you only hear the agent
  during a call. It's off by default, so the agent stays audible as before.
- `icons` replaces its icons, and `labels` its text.
