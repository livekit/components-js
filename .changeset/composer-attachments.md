---
'@livekit/agents-ui': minor
---

People can attach files to a message.

- `acceptAttachments` on `AgentComposer` and `AgentControlBar` adds an attach button. It's off by
  default. Pass file types to limit what the picker offers, such as `image/*`.
- Attached files show above the text, each with a button to remove it. They can be sent without text,
  and stay if sending fails.
- `onSend` gets them as `options.attachments`. Without `onSend`, they go through the session's chat.
- `AgentComposerAttach` and `AgentComposerAttachments` add them to your own layout.
- `AgentChatTranscript` shows a message's images, and its other files as downloads.

An agent only gets the text by default. To read the files, handle byte streams on the `lk.chat` topic
in your agent.
