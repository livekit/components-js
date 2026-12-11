---
'@livekit/agents-ui': minor
---

The audio visualizers accept any CSS color for `color`, including theme variables such as
`var(--primary)`, instead of only hex values. You can also color them with a text color class such
as `text-primary`. Aura and Wave read the resolved color again when it changes, so a theme variable
follows light and dark mode. They ignore alpha; set `opacity` on the visualizer instead.

Aura and Wave have a fallback for browsers without WebGL, where they used to render nothing. Aura
shows a glow and Wave a flat line, in the same color, growing and fading with the agent's state.

With `motion="still"`, Aura and Wave draw only when a value changes, instead of every frame.

`ReactShaderToy` takes `paused`, which draws only when its uniforms change, and `onUnsupported`,
called when WebGL isn't available or the shader fails to compile.

The visualizers list `motion` as a registry dependency, which their motion hook already imports.
