---
'@livekit/agents-ui': minor
---

`AgentChatTranscript` draws an agent thread's messages from `useThreadMessages`, as well as the room's. Text is drawn as bubbles, tool calls as markers that show whether they're running, done or failed, and handoffs as separators. `renderText`, `renderToolCall` and `renderHandoff` replace or wrap each default, `children` are drawn after the messages, and `labels` rewords the tool call and handoff text. `useAgentChatTranscriptItems` gives the same rows without the component.
