---
'@livekit/agents-ui': minor
---

Add `AgentToolCall`, which shows a tool call the agent made in a thread: whether it's running, done or failed, and, with `showDetails`, its arguments and output. `label` shows a friendlier name than the tool's, and `labels` rewords the text. `AgentChatTranscript` uses it for a thread's tool calls.
