# The V link — coding tasks delegated to OpenCode (V)

J.A.R.V.I.S answers ordinary chat itself. A coding task can be delegated to **V** (the operator's own
OpenCode agent) over OpenCode's local service HTTP API, and V's answer comes back as an ordinary reply in
the same conversation.

## What ships

| Piece | Where | Job |
| --- | --- | --- |
| `vlink.mjs` | `showcase/tauri/sidecar/vlink.mjs` | The bridge: service discovery, auto-start, session create/prompt/poll, `OpenCodeAgent` |
| `sidekick.mjs` routing | `vlinkFor(text)` / `readyAgent(text)` | Decides which requests delegate, falls back silently when the service is down |
| Integrations toggle | panel menu op `opencodebridge` | Cycles `off → code → always → off` |
| State readout | `panelState().vlink` | `{ mode, connected, version, checked }` for the panel UI |
| Tests | `test/vlink.test.mjs` | 23 unit tests over the discovery, routing, framing and stream contract |

## Transport

- **Service file**: `~/.local/state/opencode/service.json` (candidates are probed in order) gives
  `url` + `password`. Auth is HTTP Basic `opencode:<password>`.
- **CLI fallback**: newest `opencode-cli.exe` under `~/AppData/Roaming/rune-opencode.stable/cli/*` (or the
  platform's equivalent) started with `serve --service`; the bridge re-reads the service file after a
  successful start.
- **Health**: `GET /api/info` doubles as the status probe (`vlinkStatus()`).
- A down service is **never** a blocked reply: `opencodeRoute()` tries to auto-start it once, and if that
  fails the request runs on the normal provider. `ROAMIES_VLINK=off` kills delegation outright for debugging.

## Text path

OpenCode's SSE `/api/event` does not emit `session.text.*` on 2.6.6, so the bridge **polls**
`GET /api/session/{id}/message?order=desc&limit=50` (~150 ms granularity) and diffs assistant parts:

- text/reasoning parts grow in place → `text_delta` / `thinking_delta` with the new tail;
- a rewritten part that got shorter restarts from scratch (no double emission);
- tool parts map `state.status` `running|completed|error` → `tool_call_start` / `tool_call_end`;
- the session `idle` event ends the turn: `outcome` + `finish` → `turn_end` with usage, then `agent_done`.

Stop reasons map to the sidecar vocabulary: `stop→end_turn`, `tool-calls→tool_use`, `length→max_tokens`,
`content-filter→refusal`, `error→error`.

The prompt payload is one framed first message:

```
[J.A.R.V.I.S delegation] The operator's task, relayed by the J.A.R.V.I.S desktop app.
<conversation_so_far>…seed…</conversation_so_far>
<task>the request text</task>
```

Later prompts in the same session are bare task text. V's own system prompt is **not** sent — V keeps its
identity and its own tools. The `[÷]` carrier header lines are stripped from V's reply before display
(`stripCarrierFraming`).

## Resume

The OpenCode session id is memoized per conversation (`vlinkResume`), keyed by the sidecar session id, so a
rebuilt agent continues the same V session instead of starting over — mirroring `ccResume` for Claude Code.

## Routing

```js
mode = env ROAMIES_VLINK ?? config.opencodeBridge ?? 'code'   // off | code | always
code  → jobKinds(text).includes('code')   // route.mjs word classifier, no extra model call
```

`config.opencodeBridge` is persisted in `~/.gg/sidekick.json` and cycled from the panel's Integrations pane
(menu id `opencodebridge`). `agentStale = true` on every change so the next request rebuilds the agent.

## Contract notes (why the code looks like this)

- `agentEvents()` claims `stream[Symbol.asyncIterator]()` and *then* attaches `.then()` to swallow a
  rejection. `OpenCodeAgent.prompt()` therefore resolves `.then()` on a completion promise that never
  touches the queue — a draining `then()` would race the claimed iterator and steal events.
- Session creation is memoized in one in-flight promise, so `warm()` and `prompt()` never double-create.
- The newest seed message always lands even when it alone exceeds the token budget (older ones are trimmed).
- First-token watchdog: `FIRST_TOKEN_MS` (12 s) sets `retryWanted`; V runs cold (~30 s on the live probe),
  so delegation turns must not be treated as stalled by that watchdog — the poll keeps emitting deltas.

## Live evidence

Round-trip probe (2026-12-23): `deltas:1, thinks:1, text:"VLINK_OK", ms:29771`,
session `ses_d5e56b62dffeDJkxxEpGDDNChL`, `stop:"end_turn"`,
usage `{input:66470, output:5, reasoning:612, cacheRead:3200}`, `agent_done totalTurns:1`.

## Debugging

```sh
cd showcase/tauri/sidecar
node --test test/vlink.test.mjs     # 23 tests
ROAMIES_VLINK=off npm start          # delegation off entirely
```

Logs land in `~/.gg/sidekick/logs/` — look for `vlink_down`, `vlink_route`, `first_token_timeout`.
