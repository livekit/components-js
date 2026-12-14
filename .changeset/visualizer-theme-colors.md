---
'@livekit/agents-ui': minor
---

The audio visualizers accept any CSS color for `color`, including theme variables such as
`var(--primary)`, instead of only hex values. Without `color`, every visualizer uses `text-primary`,
and a text color class in `className` overrides it. Aura and Wave no longer
default to `#1FD5F9`; pass `color="#1FD5F9"` to keep it. Aura and Wave read the resolved color again
when it changes, so a theme variable follows light and dark mode. They ignore alpha; set `opacity`
on the visualizer instead.
