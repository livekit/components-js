---
'@livekit/agents-ui': minor
---

The audio visualizers accept any CSS color for `color`, including theme variables such as
`var(--primary)`, instead of only hex values. You can also color them with a text color class such
as `text-primary`. Aura and Wave read the resolved color again when it changes, so a theme variable
follows light and dark mode. They ignore alpha; set `opacity` on the visualizer instead.
