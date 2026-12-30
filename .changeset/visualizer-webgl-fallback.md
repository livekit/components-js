---
'@livekit/agents-ui': minor
---

Aura and Wave have a fallback for browsers without WebGL, where they used to render nothing. Aura
shows `AgentAudioVisualizerRadial` and Wave shows `AgentAudioVisualizerBar`, with the same size,
state, color, and audio. Pass `fallback` to show something else, or `null` to show nothing.

`ReactShaderToy` takes `onUnsupported`, called when WebGL isn't available or the shader fails to
compile.
