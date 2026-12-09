---
'@livekit/agents-ui': minor
---

Respect `prefers-reduced-motion` in the audio visualizers (Aura, Bar, Grid, Radial, Wave). With
Reduce Motion on, they switch to a calm mode: the ambient flow slows to 5%, state patterns step
3× slower, voice-driven movement keeps 30% of its range, and the Radial spin stops. Each
visualizer also takes a `motion` prop (`'auto' | 'full' | 'calm' | 'still'`) to override the
setting; `still` gives each state a steady look with no ongoing motion.
`auto` also follows `<MotionConfig reducedMotion="always">` from `motion/react`, and the exported
visualizer hooks take the same `motion` preference (default `'auto'`), so a custom visualizer
built on them follows the setting too. The Grid animator hook takes `{ radius, motion }` as its
fifth argument; a number still works as the radius.
