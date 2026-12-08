---
'@livekit/components-core': patch
---

Send the legacy chat message only to the `destinationIdentities` passed to `send`, so a private chat message is no longer broadcast to the whole room on the legacy topic.
