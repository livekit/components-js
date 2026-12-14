---
'@livekit/agents-ui': minor
---

`AgentChatTranscript` announces new messages from the agent and other participants to screen
readers. It waits until a message stops changing, so streaming replies aren't read word by word,
and a reply that keeps going after a pause announces only the new part. Each message waits for its
own pause, so a long reply doesn't hold back others, and a rewritten message is announced again in
full. Markdown is read as plain text, and an unfinished link or code span waits a moment to finish.

It skips what people already hear or wrote: transcripts of audio, such as the agent's spoken
replies, your own messages, and history (what's on screen at mount, messages that arrive together,
and messages loaded above the conversation). Text replies are announced, including an agent's when
its audio is off.

- `labels.messageAnnouncement` gets the text and its message, and says who's speaking: "Agent" for
  agents, and the participant's name for anyone else.
