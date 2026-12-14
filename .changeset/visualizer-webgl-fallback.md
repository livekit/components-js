---
'@livekit/agents-ui': minor
---

Aura and Wave have a fallback for browsers without WebGL, where they used to render nothing. Aura
shows a glow and Wave a flat line, in the same color, growing and fading with the agent's state.

`ReactShaderToy` takes `onUnsupported`, called when WebGL isn't available or the shader fails to
compile.
