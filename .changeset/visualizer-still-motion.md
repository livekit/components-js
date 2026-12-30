---
'@livekit/agents-ui': minor
---

With `motion="still"`, Aura and Wave draw only when a value changes, instead of every frame.

`ReactShaderToy` takes `paused`, which draws only when its uniforms change.

The visualizers list `motion` as a registry dependency, which their motion hook already imports.
