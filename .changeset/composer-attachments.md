---
'@livekit/agents-ui': minor
---

Your own button can attach files to a message.

- `useAgentComposerAttachments` attaches files from a button inside `AgentComposer`, or in
  `AgentControlBar`'s `inputActions`.
- `AgentComposerAttachments` shows the files, each with a button to remove it. `AgentControlBar`
  includes it with `inputActions`.
- Files can be sent without text, and stay if sending fails. `onSend` gets them as
  `options.attachments`. Without `onSend`, they go through the session's chat.
- `AgentChatTranscript` shows a message's images, and its other files as downloads.

An agent only gets the text by default. To read the files, handle byte streams on the `lk.chat` topic
in your agent.
