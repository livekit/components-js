---
'@livekit/agents-ui': patch
---

Respect `prefers-reduced-motion: reduce` in the audio visualizers. Aura and Wave hold a still
frame per agent state, Bar, Grid and Radial stop their sequencers and hold one highlight per
state, and none of them follow the volume while speaking. `ReactShaderToy` gains a `paused` prop.
