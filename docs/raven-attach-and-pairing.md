# Raven attach and pairing — operator runbook

Raven (EverMind, Apache-2.0, 0.2.x) is a self-improving agent harness with
EverOS memory, SkillForge skills, and Sentinel proactivity. The desktop
attaches to Raven's **headless gateway on 18792**, which is **WebSocket RPC**
— there is no OpenAI-compatible `/v1/chat/completions` surface.

## Scope

- Install Raven and verify the `/rpc` lane is reachable.
- Configure a model provider so turns can run.
- Pair Raven with Hermes, and Hermes / cubecloud-agent with Raven, over ACP.

## Out of scope

- Writing or echoing the gateway token. It stays in `~/.raven/serve.json`
  (0600) and is read in memory by the desktop adapter; never commit it.

## 1. Install

The Windows installer lands `raven.exe` in `%USERPROFILE%\.local\bin`
(that directory is already on the desktop's enhanced PATH):

```powershell
raven --version          # 0.2.x
raven serve --port 18792 # headless gateway (WebSocket RPC)
```

`raven serve` writes `~/.raven/serve.json` with `{port, token, pid, cookie,
boot_id}`. Verify health:

```powershell
curl http://127.0.0.1:18792/health
# {"ok":true,"service":"raven-serve",...}
```

## 2. Configure a model provider

Turns fail with `model_not_available` / `internal_error` until a provider is
configured. The desktop adapter turns that into an actionable error delta
(`Run \`raven onboard\`…`). Run the wizard once, or point Raven at a local
OpenAI-compatible endpoint:

```powershell
raven onboard
# or
raven provider set custom --api-key <key> --api-base http://127.0.0.1:11434/v1
raven provider use custom/<model-id>
```

## 3. Attach from the desktop

The desktop's Raven harness adapter speaks `/rpc` directly:

```
ws://127.0.0.1:18792/rpc    X-Raven-Token: <token from serve.json>
  → system.hello     {client_version, surface:"shell"}
  → turn.subscribe   {session_key}
  → turn.send        {session_key, content, channel:"tui", chat_id}
  ← event notifications: token.delta / thinking.delta / tool.start /
    tool.complete / message.complete / error
```

Select **Raven** in Settings → Runtime lane (writes `runtime.provider =
"raven"`). The adapter streams deltas into Chat and relays Stop into
`turn.cancel`. The 18793 WebUI (`raven web`) is a separate interactive
surface.

## 4. Pairing over ACP

Raven and Hermes both speak the Agent Client Protocol (ACP) over stdio,
which is what the pairings use. Nothing here needs an OpenAI `/v1` route.

**The desktop is itself an ACP client.** One list in `config.yaml` pairs
every agent, and the `acp` runtime lane drives whichever entry you name:

```yaml
# <HERMES_HOME>/config.yaml  (Windows: %LOCALAPPDATA%\hermes\config.yaml)
acp:
  agents:
    - name: Raven
      command: raven acp
    - name: Hermes
      command: hermes acp --accept-hooks
```

Then in Settings → Runtime lane pick **ACP agent** (writes
`runtime.provider = "acp"`); `runtime.acp_agent` narrows to one entry by
name (default: the first). The lane spawns the agent per turn, runs
`initialize → session/new → session/prompt`, maps `session/update` onto the
shared harness deltas, and sends `session/cancel` on Stop.

**Pairing topology** — both directions are config, none needs a third-party
CLI as the middleman:

| Direction | How | Verify |
|---|---|---|
| **Desktop → agent** | `acp.agents` list + `runtime.provider = acp` | Settings shows *ACP agent* ready with N configured |
| **Raven → Hermes** | Raven subagent preset `hermes` (`hermes acp --accept-hooks`) | `subagents.list` shows `Hermes Agent` (kind `acp`, enabled) |
| **Hermes → Raven** | Hermes user provider plugin `raven-acp` (`raven acp`) | `get_provider_profile("raven-acp")` resolves on Hermes ≥ 0.23 |
| **cubecloud-agent → Raven** | `~/.cubecloud/config.yaml` `acp.agents: [{name: Raven, command: raven acp}]` | `acp_config_summary(load_config()).configured == True` |

### Hermes → Raven plugin location

Hermes loads user model-provider plugins from
`$HERMES_HOME/plugins/model-providers/<name>/` (`__init__.py` +
`plugin.yaml`). The `raven-acp` profile is an `external_process` provider
(`process_command: "raven"`, `process_args: ("acp",)`, `base_url:
"acp://raven"`). Hermes 0.20.x has no generic external-process hook and
silently skips the plugin; Hermes 0.23.x resolves it to `raven.EXE`.
Raven's `acp` surface drops session `mcpServers` it cannot scope, so it
accepts the `session/new` frame cubecloud-agent sends without a kill switch.

## Security floor

Do not paste the gateway token into a chat transcript, log, or file in the
repo. If it leaked, rotate it: stop `raven serve` and delete
`~/.raven/serve.json`, then restart the gateway.
