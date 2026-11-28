---
'@livekit/agents-ui': minor
---

Respect `prefers-reduced-motion` in the audio visualizers (Aura, Bar, Grid, Radial, Wave). With
Reduce Motion on, they switch to a calm mode: the ambient flow slows to 5%, state patterns step
3× slower, voice-driven movement keeps 30% of its range, and the Radial spin stops. Each
visualizer also takes a `motion` prop (`'auto' | 'full' | 'calm' | 'still'`) to override the
setting; `still` gives each state a steady look with no ongoing motion.
