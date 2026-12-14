---
'@livekit/agents-ui': minor
---

The audio visualizers accept any CSS color for `color`, including theme variables such as
`var(--primary)`, instead of only hex values. Without `color`, every visualizer inherits the current
text color, so a class such as `text-primary` on it or a parent colors it. Aura and Wave no longer
default to `#1FD5F9`; pass `color="#1FD5F9"` to keep it. Aura and Wave read the resolved color again
when it changes, so a theme variable follows light and dark mode. They ignore alpha; set `opacity`
on the visualizer instead.
