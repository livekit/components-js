---
'@livekit/components-react': patch
---

Give icon-only controls an accessible name. In the `minimal` variation, `ControlBar` keeps each button label as visually hidden text, so screen readers still announce the unread-message count on the chat toggle. `VoiceAssistantControlBar` names its microphone toggle, and the `MediaDeviceMenu` trigger gets a default `aria-label` when it has no content.
