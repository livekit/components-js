---
'@livekit/agents-ui': minor
---

Add `AgentAudioVisualizerEyes`, an expressive face for an agent: eyes on a body, with an optional
mouth, that react to every agent state and Expressive Mode mood. Pass the mood from
`useAgentExpression()` as `mood`. The eyes glance around, blink, and can follow the pointer, and
while the agent speaks the face moves with the audio level and the mouth opens with it.

Choose the body's shape, fill and outline, the eyes' shape, size, gap and corner rounding, eye
sockets and catchlights, and the mouth's shape and size. `turn` turns the whole face toward its
gaze, `viseme` or `lipSync` shape the mouth to the sound, and `controlRef` blinks or steers the gaze
on demand. Like the other visualizers it follows `motion` and the theme's colors.

The session view and popup blocks take it as `audioVisualizer={{ type: 'eyes' }}`.
