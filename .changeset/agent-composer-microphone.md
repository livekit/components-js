---
'@livekit/agents-ui': minor
---

Add `AgentComposerMicrophone`, which turns the session's microphone on so the agent can hear you.

- It shows a waveform. While it's on, bars move with your voice so you can see it works, and the
  placeholder changes to "Listening…". It shows a spinner while the microphone starts, and a
  crossed-out waveform and a badge when access is blocked or the microphone is unavailable, with a
  tooltip that says what to do. It's built on `AgentIconToggle`.
- With `onSend`, pass `isListening`, `onListeningChange`, `isMicrophonePending`, and `microphoneError`
  to use it. Pass `microphoneTrack` too for the bars; without it, the button shows a stop icon.
- Without `onSend`, it hides when the participant can't publish audio. With `pauseAgentAudio`, it
  starts and ends a call: the agent's audio is paused while it's off, so you only hear the agent
  during a call. It's off by default, so the agent stays audible as before.
- It's the same size as the send button, whichever shadcn style your project uses.
- `icons` replaces its icons, and `labels` its text.
