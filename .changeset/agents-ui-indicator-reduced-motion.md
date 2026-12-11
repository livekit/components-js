---
'@livekit/agents-ui': patch
---

Respect `prefers-reduced-motion` in `AgentChatIndicator` and the popup trigger. The indicator drops its scale pulse for a slow, shallow fade (or a steady dot with `motion="still"`), and the trigger's connecting ring stops spinning. `AgentChatIndicator` takes the same `motion` prop as the visualizers.
