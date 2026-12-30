---
'@livekit/agents-ui': patch
---

Fix long messages freezing the page while `AgentChatTranscript` prepares them for screen readers,
such as ones with thousands of blank lines or unfinished bold markers.
