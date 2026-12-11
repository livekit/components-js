---
'@livekit/agents-ui': minor
---

Add `AgentConversationEnded`, which tells the user that a conversation can't go on and offers a
next step. It takes a `reason`: `ended`, `expired` or `unavailable`.

- Without children, it shows the reason's title and description, and an action when you pass
  `onAction`.
- `AgentConversationEndedTitle`, `AgentConversationEndedDescription` and
  `AgentConversationEndedAction` change the layout. The action takes `asChild`, such as for a link.
- `labels` rewords or translates its text.
- Screen readers announce it as a status.
