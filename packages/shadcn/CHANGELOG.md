# @agents-ui

## 1.1.0

### Minor Changes

- Add `AgentCallButton`, a button that starts a call, with a `useAgentCallButton` hook for its logic. - [#1599](https://github.com/livekit/components-js/pull/1599) ([@jeffdaley](https://github.com/jeffdaley))
  
  - It shows when the call is connecting, and says why the call or the microphone couldn't start. It
    renders nothing during a call.
  - It takes the variants and sizes of the shadcn `Button`. The `icon` sizes fit beside the send button
    in `AgentComposer`, and use the text as the tooltip and the name for screen readers.
  - It starts the session by default. `onStartCall` replaces that, such as to create a conversation
    first.
  - `tracks` sets the devices a call starts with, such as to start muted. `onStartCall` gets them too.
  - `showError={false}` turns off its error tooltip and badge, to show your own message with
    `onCallError` and `onDeviceError`.
- `AgentChatTranscript` shows your own messages as plain text, so line breaks stay as you typed them. - [#1558](https://github.com/livekit/components-js/pull/1558) ([@jeffdaley](https://github.com/jeffdaley))
  `labels` rewords or translates its text.
- On touch screens, Return in `AgentComposer` adds a new line instead of sending, and so does - [#1562](https://github.com/livekit/components-js/pull/1562) ([@jeffdaley](https://github.com/jeffdaley))
  Return in `AgentControlBar`'s chat input. `AgentComposerInput`'s `sendOnEnter` overrides this.
- Add `AgentComposer`, a text input for sending messages to an agent, with `AgentComposerField`, - [#1559](https://github.com/livekit/components-js/pull/1559) ([@jeffdaley](https://github.com/jeffdaley))
  `AgentComposerInput`, and `AgentComposerSubmit` parts and a headless `useAgentComposer` hook.
  
  - It sends through the session's chat by default. While a message sends, the input is read-only
    and keeps focus, and the send button shows a spinner. The input clears once the message is sent,
    and keeps it if sending fails, with `onError` reporting the error, such as for a toast. While the
    session connects, it's disabled and says so.
  - Enter sends and Shift+Enter adds a new line.
  - The default layout has a bordered field with a focus ring, and a "Message" placeholder.
  - `AgentComposer` takes a `labels` prop, so you can reword or translate its built-in text.
  - `icons.send` and `icons.sending` replace the send button's icons.
  - Calling `preventDefault` in `onSubmit` cancels the send.
  
  `AgentControlBar` uses `AgentComposer` for its chat input, which changes it in these ways:
  
  - The input keeps focus while a message sends.
  - Enter doesn't send while an input method editor is composing.
  - The input's text is 16px on small screens, so iOS doesn't zoom in when you tap it.
  - The send button has an `aria-label` as well as its `title`: "Send message", and "Sending…" while
    a message sends.
  - The send button's tap target is 44px, with no change to its look.
  - The send button's spinner turns more slowly when the system asks for reduced motion.
- Add `AgentIconToggle`, an icon toggle whose tooltip says what went wrong and opens on touch screens, with a `describeMediaError` helper. `AgentTrackToggle` and the control bar's transcript toggle use it, and `AgentTrackToggle` ignores presses while pending. - [#1588](https://github.com/livekit/components-js/pull/1588) ([@jeffdaley](https://github.com/jeffdaley))
- `AgentControlBar` now says why the microphone or camera couldn't start, with a badge, a tooltip that opens after a press, and a screen reader announcement. Its toggles keep focus and show a spinner while a track starts. Pass `error` to `AgentTrackToggle` or `AgentTrackControl` to show your own. With no device, `AgentTrackControl` keeps its toggle focusable and says so, and `describeMediaError` describes a `NotFoundError`. - [#1587](https://github.com/livekit/components-js/pull/1587) ([@jeffdaley](https://github.com/jeffdaley))
- Respect `prefers-reduced-motion` in the audio visualizers (Aura, Bar, Grid, Radial, Wave). With - [#1528](https://github.com/livekit/components-js/pull/1528) ([@imjustinliao](https://github.com/imjustinliao))
  Reduce Motion on, they switch to a calm mode: the ambient flow slows to 5%, state patterns step
  3× slower, voice-driven movement keeps 30% of its range, and the Radial spin stops. Each
  visualizer also takes a `motion` prop (`'auto' | 'full' | 'calm' | 'still'`) to override the
  setting; `still` gives each state a steady look with no ongoing motion.
  `auto` also follows `<MotionConfig reducedMotion="always">` from `motion/react`, and the exported
  visualizer hooks take the same `motion` preference (default `'auto'`), so a custom visualizer
  built on them follows the setting too. The Grid animator hook takes `{ radius, motion }` as its
  fifth argument; a number still works as the radius.
- `AgentChatTranscript` announces new messages from the agent and other participants to screen - [#1502](https://github.com/livekit/components-js/pull/1502) ([@jeffdaley](https://github.com/jeffdaley))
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
- `AgentControlBar` uses the same colors with every `variant`: solid red for End call, pale red for a - [#1607](https://github.com/livekit/components-js/pull/1607) ([@jeffdaley](https://github.com/jeffdaley))
  microphone or camera that's off, and blue for screen share and chat while they're on.
  
  - Every other button is gray, or bordered with `variant="outline"`.
  - With `livekit`, End call is solid red instead of pale red.
  - Screen share keeps the same icon when it's off, instead of a crossed-out one.
  - Icons are at full strength whether a button is on or off, and only fade when it's disabled.
  - The End call button's text is in sentence case, except with `livekit`, where it stays uppercase.
  - `AgentTrackControl` and `AgentTrackToggle` have the same styles on their own.
- With `motion="still"`, Aura and Wave draw only when a value changes, instead of every frame. - [#1566](https://github.com/livekit/components-js/pull/1566) ([@jeffdaley](https://github.com/jeffdaley))
  
  `ReactShaderToy` takes `paused`, which draws only when its uniforms change.
  
  The visualizers list `motion` as a registry dependency, which their motion hook already imports.
- The audio visualizers accept any CSS color for `color`, including theme variables such as - [#1565](https://github.com/livekit/components-js/pull/1565) ([@jeffdaley](https://github.com/jeffdaley))
  `var(--primary)`, instead of only hex values. Without `color`, every visualizer uses `text-primary`,
  and a text color class in `className` overrides it. Aura and Wave no longer
  default to `#1FD5F9`; pass `color="#1FD5F9"` to keep it. Aura and Wave read the resolved color again
  when it changes, so a theme variable follows light and dark mode. They ignore alpha; set `opacity`
  on the visualizer instead.
- The audio visualizers show a thinking animation while an agent works on a text reply in a thread, and a listening one while a call connects with the microphone already recording. The wave rests when the agent is idle or failed. - [#1602](https://github.com/livekit/components-js/pull/1602) ([@jeffdaley](https://github.com/jeffdaley))
- Aura and Wave have a fallback for browsers without WebGL, where they used to render nothing. Aura - [#1568](https://github.com/livekit/components-js/pull/1568) ([@jeffdaley](https://github.com/jeffdaley))
  shows `AgentAudioVisualizerRadial` and Wave shows `AgentAudioVisualizerBar`, with the same size,
  state, color, and audio. Pass `fallback` to show something else, or `null` to show nothing.
  
  `ReactShaderToy` takes `onUnsupported`, called when WebGL isn't available or the shader fails to
  compile.

### Patch Changes

- `AgentChatTranscript` stays fast on messages with many `[` characters, and reads links whose URL has parentheses. - [#1574](https://github.com/livekit/components-js/pull/1574) ([@thomasyuill-livekit](https://github.com/thomasyuill-livekit))
- Read `AgentControlBar`'s connection state from the session in `SessionProvider` when `isConnected` isn't passed, so End call works without the prop. Passing `isConnected` still overrides it. - [#1555](https://github.com/livekit/components-js/pull/1555) ([@jeffdaley](https://github.com/jeffdaley))
- `AgentDisconnectButton` no longer submits the form it's in. Inside `AgentComposer`, ending a call also - [#1599](https://github.com/livekit/components-js/pull/1599) ([@jeffdaley](https://github.com/jeffdaley))
  sent the message being typed.
- The `nextjs-api-token-route` registry item now validates `room_config` before it adds it to the - [#1590](https://github.com/livekit/components-js/pull/1590) ([@thomasyuill-livekit](https://github.com/thomasyuill-livekit))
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
- The `AgentPopup_01` button is no longer red after an error, since pressing it only closes the popup. - [#1608](https://github.com/livekit/components-js/pull/1608) ([@jeffdaley](https://github.com/jeffdaley))
  It's still red during a call, when it ends the call.
- `AgentTrackControl` no longer briefly disables its toggle and drops its device menu on each render when `onMediaDeviceError` is an inline function. - [#1603](https://github.com/livekit/components-js/pull/1603) ([@jeffdaley](https://github.com/jeffdaley))
- Updated dependencies: @livekit/components-react@2.9.27

## 1.0.10

### Patch Changes

- Fix `ReactShaderToy` drawing every frame twice. Its setup code and its visibility observer each - [#1514](https://github.com/livekit/components-js/pull/1514) ([@thomasyuill-livekit](https://github.com/thomasyuill-livekit))
  started a draw loop. All shader visualizers (Aura, Wave) did double the GPU work until the canvas
  left the screen and came back.
- Updated dependencies: @livekit/components-react@2.9.26

## 1.0.9

### Patch Changes

- Small fixes across Agents UI: - [#1495](https://github.com/livekit/components-js/pull/1495) ([@jeffdaley](https://github.com/jeffdaley))

  - Focus the chat input when the control bar's chat opens.
  - Have the Aura visualizer follow changes to the page's `dark` class, and keep its light-mode color
    consistent across agent states. Resting states no longer wash out to a lighter blue, and pulses
    fade lighter toward the background.
  - Jump `AgentChatTranscript` to the end when you send a message after scrolling up, unless
    `autoScroll` is off or `scrollAnchor` already anchors your messages.
  - Remove an unreachable `inert` check from the `AgentPopup_01` error overlay.

- Honor `scrollAnchor={true}` in the chat transcript as an alias for `'any'`, - [#1478](https://github.com/livekit/components-js/pull/1478) ([@mtb24](https://github.com/mtb24))
  anchoring every message while preserving the existing sender-specific modes.
- Updated dependencies [[`6be1b95`](https://github.com/livekit/components-js/commit/6be1b9528db0b234e5d2231ce696500d141850f0), [`2a4e3fc`](https://github.com/livekit/components-js/commit/2a4e3fcc2697b6f1d2671e21757e6109c2aaf9d0), [`cf1c4f6`](https://github.com/livekit/components-js/commit/cf1c4f694e0e56e9a3aeffd5bd98f47418a00f2e), [`d3e5c8a`](https://github.com/livekit/components-js/commit/d3e5c8ab0a6c26da732d0ac335c91d947150f648), [`f3c995c`](https://github.com/livekit/components-js/commit/f3c995cb6734e3feaeb92abe8f29c5337a242295), [`af10b16`](https://github.com/livekit/components-js/commit/af10b169a751a74b9c89ae60bd05845c63dc021e), [`0360cd5`](https://github.com/livekit/components-js/commit/0360cd5f9c2917f583779cf4fbba60c7a9f4343b), [`21c767b`](https://github.com/livekit/components-js/commit/21c767b62a0b3a0078189720dba1e12d8781c54b), [`536b054`](https://github.com/livekit/components-js/commit/536b0547005672d7899cb77d775075bc65853fd5), [`3f74806`](https://github.com/livekit/components-js/commit/3f74806f1c8484b2eb2fd40773dd1be80760750c)]:
  - @livekit/components-react@2.9.25

## 1.0.8

### Patch Changes

- Add `useAgentExpression` to the React SDK, reading the mood the agent publishes on `lk.expression`. - [#1415](https://github.com/livekit/components-js/pull/1415) ([@theomonnom](https://github.com/theomonnom))

- Updated dependencies [[`e05b190`](https://github.com/livekit/components-js/commit/e05b190d9d6abb968a339105783d356b5ad02c2b), [`2da3e59`](https://github.com/livekit/components-js/commit/2da3e59e9854cde26cbeadcf8a5732ea42163bfa)]:
  - @livekit/components-react@2.9.24

## 1.0.7

### Patch Changes

- Updated dependencies [[`87220e4dd61b926023ce0d041e6fcf310f515edf`](https://github.com/livekit/components-js/commit/87220e4dd61b926023ce0d041e6fcf310f515edf)]:
  - @livekit/components-react@2.9.23

## 1.0.5

### Patch Changes

- Updated dependencies [[`4288fb709622d5f592b8f199429aadacef8d9b37`](https://github.com/livekit/components-js/commit/4288fb709622d5f592b8f199429aadacef8d9b37), [`d5b64eb6ad48a9dbb7753ddca2c71c0ef418b512`](https://github.com/livekit/components-js/commit/d5b64eb6ad48a9dbb7753ddca2c71c0ef418b512)]:
  - @livekit/components-react@2.9.22

## 1.0.4

### Patch Changes

- Updated dependencies [[`6a6af9ec1f6eb1dbf931041da4b239c14b9a02df`](https://github.com/livekit/components-js/commit/6a6af9ec1f6eb1dbf931041da4b239c14b9a02df), [`171d21aa24df8ff9259ade332aed4cfd5a33a9f1`](https://github.com/livekit/components-js/commit/171d21aa24df8ff9259ade332aed4cfd5a33a9f1), [`84df6f25c99a15d66b74e011f27d06ad9cee3c09`](https://github.com/livekit/components-js/commit/84df6f25c99a15d66b74e011f27d06ad9cee3c09), [`dd9a4f4d27d0d1462265e9fc83704d161eac06a2`](https://github.com/livekit/components-js/commit/dd9a4f4d27d0d1462265e9fc83704d161eac06a2), [`91bb48ce3da689e7a473ad16cd6fa708a20cea15`](https://github.com/livekit/components-js/commit/91bb48ce3da689e7a473ad16cd6fa708a20cea15)]:
  - @livekit/components-react@2.9.21

## 1.0.3

### Patch Changes

- Updated dependencies [[`5e174e11d5ab6f8678ae144f11360e9cc6901d1e`](https://github.com/livekit/components-js/commit/5e174e11d5ab6f8678ae144f11360e9cc6901d1e)]:
  - @livekit/components-react@2.9.20

## 1.0.2

### Patch Changes

- Updated dependencies [[`7b3d1f05d428cdcce3334a4f0ceac266a345578c`](https://github.com/livekit/components-js/commit/7b3d1f05d428cdcce3334a4f0ceac266a345578c)]:
  - @livekit/components-react@2.9.19

## 1.0.1

### Patch Changes

- Updated dependencies [[`8558fe9d6ff17ef68ccc8de880c04969cf9fafb4`](https://github.com/livekit/components-js/commit/8558fe9d6ff17ef68ccc8de880c04969cf9fafb4), [`35a44b03a1e6b3949c8e39007999da41d31ebfd7`](https://github.com/livekit/components-js/commit/35a44b03a1e6b3949c8e39007999da41d31ebfd7), [`6912c0e2d0ae3b31db97bd2eac09135345e0db11`](https://github.com/livekit/components-js/commit/6912c0e2d0ae3b31db97bd2eac09135345e0db11), [`7790393773e71d640544f3794f5b72936e3aea42`](https://github.com/livekit/components-js/commit/7790393773e71d640544f3794f5b72936e3aea42), [`b4e750a8d12e88e444ac2a9338c562c0e198d0fc`](https://github.com/livekit/components-js/commit/b4e750a8d12e88e444ac2a9338c562c0e198d0fc)]:
  - @livekit/components-react@2.9.18
