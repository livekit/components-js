---
'@livekit/components-react': patch
---

`useSession`'s `start` rejects with the connection's error when a device is blocked too. Before, the
device's error came first and hid that the call had failed. If only the device fails, `start` still
rejects with its error, now once the session is connected.
