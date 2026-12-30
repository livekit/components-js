---
'@livekit/agents-ui': minor
---

Add `useMessageAnnouncement`, the hook `AgentChatTranscript` uses to announce new messages to screen
readers, so custom transcripts can announce them the same way. It returns the announcements to
render in a visually hidden live region.
