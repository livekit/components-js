---
'@livekit/agents-ui': minor
---

`AgentComposer` takes `maxLength` and `draftKey`, and adds an `AgentComposerCharacterCount` part.

- With `maxLength`, a count like "12/200" sits beside the buttons in a row below the input; typing
  past the limit is allowed, the count turns red, and sending waits until the message fits. Emoji
  and accented letters count as one character.
- Pass `draftKey` to keep unsent text across reloads.
