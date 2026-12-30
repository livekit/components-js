---
'@livekit/agents-ui': patch
---

The `nextjs-api-token-route` registry item now validates `room_config` before it adds it to the
token. Before, it copied the request's room configuration unchanged, so a client was able to set any
room option and dispatch any agent.

- The route copies only the agent dispatch into the token. It ignores other room options.
- A client can dispatch only the agent in the `AGENT_NAME` environment variable. A request for
  another agent returns a 400. If `AGENT_NAME` is blank, automatic dispatch works as before.
- A request that sets a `deployment` returns a 400. A comment shows how to allow one.
- A malformed `room_config` returns a 400, not a 500. An empty request body no longer fails.
- A comment at the top of the file says that the route is a development example only. It lists
  what a production endpoint must also do: authenticate the request, set the room name and
  identity on the server, and validate `room_config`.
- The route imports `RoomConfiguration` and `RoomAgentDispatch` from `livekit-server-sdk`, so the
  registry item no longer installs `@livekit/protocol`.
