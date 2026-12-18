---
'@livekit/agents-ui': patch
---

`ReactShaderToy` now listens for `webglcontextlost`, stops its `requestAnimationFrame` draw loop when the context is lost, and calls `onUnsupported` so Aura and Wave fall back to `AgentAudioVisualizerRadial` and `AgentAudioVisualizerBar` instead of staying stuck on a dead canvas. On unmount, WebGL resources (`useProgram`, `deleteProgram`, `deleteBuffer`, `deleteTexture`) are now released before calling `WEBGL_lose_context.loseContext()`.
