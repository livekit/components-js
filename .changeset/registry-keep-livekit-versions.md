---
'@livekit/agents-ui': patch
---

Stop replacing the app's `@livekit/components-react` and `livekit-client` when you add an Agents UI component. The registry now names them without a version, so `shadcn add` installs them only when the app doesn't have them yet and leaves newer and preview builds alone.
