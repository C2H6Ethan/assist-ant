# Design: nas-assistant version 1

Status: draft, 2026-12-18. Terms follow `GLOSSARY.md`. Decisions and sources are in `docs/research.md` (D1 to D10) and `docs/adr/`.

## Goals

- The owner asks by Telegram text and gets short answers about the NAS and the web.
- Read actions run at once. Write actions run only after the owner's confirmation, enforced in code.
- A web page can never cause a write action.
- Simple NAS requests answer in a few seconds; web tasks in 20 to 60 seconds.
- The whole assistant fits in about 1 GB of RAM at peak, with the browser running only on demand.
- Adding voice later means adding a channel, not changing the core.
- Every slice is tested automatically (fake model, fake NAS APIs) and by hand on the real NAS.

## Non-goals for version 1

- Voice, satellites and wake words (later, through a new channel).
- Write actions beyond the v1 list: no qBittorrent, SABnzbd, Jellyfin or Seerr writes, no notes editing by the assistant.
- Shell, file editing or arbitrary Docker commands for the agent.
- Logging in to websites, buying things, or filling in forms.
- Long-term memory across sessions (see `docs/ideas.md`).
- Updating the assistant's own stack from chat.
- More than one user.

## Architecture overview

```
 Owner (Telegram app)
        |  long polling (outbound only)
        v
 +------------------------------ core container ------------------------------+
 |  TelegramChannel --> Core ----------------------> AgentRunner               |
 |   (owner filter)     | confirmation intercept      | home profile (Haiku)   |
 |                      | request queue               | web profile (Sonnet)   |
 |                      v                             v                        |
 |               PendingActions <-- propose tools   claude subprocess          |
 |                      |            (tool layer) <-- in-process MCP tools     |
 |                      v                 |                                    |
 |                  Executor              | read calls                         |
 |                      |                 v                                    |
 |                      +----> Sonarr / Radarr HTTP APIs (LAN)                 |
 |                      +----> Runner HTTP (control network)                   |
 |  Notes (read only)   AuditLog (append only)                                 |
 +----------------------|--------------------------------|---------------------+
                        | control network (internal)     | browser network (internal)
                        v                                v
               runner container                 browser container (Playwright MCP)
               Docker socket, compose CLI                |
               stacks folder (read only)                 v
                                                 egress proxy (smokescreen) --> internet
```

The core is the only container on the normal LAN network. The runner and the browser each sit on their own internal network. The core listens on no port.

## Components and interfaces

Signatures are pseudo-TypeScript to show shape, not final code.

### Channel

The core knows channels only through this interface. Telegram is the only v1 channel; a voice channel (Home Assistant) is added later the same way.

```
interface Channel {
  name: "telegram" | "voice"
  start(onInbound: (msg: Inbound) => void): Promise<void>
  send(msg: Outbound): Promise<void>
}
Inbound  { channel, text, receivedAt }          // only owner messages ever arrive
Outbound { kind: "reply" | "detail" | "readback" | "status", text }
```

TelegramChannel runs grammY with long polling. Its first middleware drops every update unless the sender ID and the private chat ID both equal the owner ID and it is a new text message. Dropped updates get no reply and one log line. `detail` messages are long results (menus, price lists) sent as a separate message and split at Telegram's 4096 character limit. A voice channel would speak `reply` and forward `detail` to Telegram.

### Core

```
class Core {
  handle(msg: Inbound): void            // returns at once
}
```

For each inbound message, in order:
1. If a pending action exists, the confirmation intercept decides (see the state machine). A "yes" never reaches the agent.
2. `/stop` aborts the running request. `/usage` shows the last known plan usage. `/notes` shows the notes file.
3. Otherwise the message joins a queue. One request runs at a time; at most 3 wait, and the owner is told when the assistant is busy.

The core starts the home agent for each request. If the home agent called `start_web_task`, the core runs the web agent after the home turn ends, then sends its answer.

### Agent runner and profiles

```
interface AgentRunner {
  run(req: { profile: "home" | "web", prompt: string, sessionId?: string,
             signal: AbortSignal }): Promise<AgentResult>
}
AgentResult { text, sessionId, toolCalls, usage, costEstimate, error? }
```

ClaudeAgentRunner uses the Agent SDK `query()`. ScriptedAgentRunner is the test double: it plays a script of tool calls and text against the real tool layer.

Shared SDK options: `tools: []` (no built-ins), `settingSources: []`, `permissionMode: "dontAsk"`, our tools listed by full name in `allowedTools`, a `PreToolUse` hook (with `onFailure: "block"`) that denies anything outside the profile and writes the audit log, a `PostToolUse` hook for results, explicit `env`, `maxTurns`, `maxBudgetUsd`.

- **Home profile:** model `claude-haiku-5-5`, effort `low`, max 8 turns. Tools: NAS read tools, propose tools, `start_web_task`, `read_notes`. System prompt: role, reply style (short), rules, notes text.
- **Web profile:** model `claude-sonnet-5-5`, effort `medium`, max 25 turns. Tools: Playwright MCP over HTTP, built-in `WebSearch`. No NAS tools, no propose tools. Notes passed: delivery area and food preferences only. Returns a short answer and an optional detail block.

Sessions: the core keeps one session ID per profile and resumes it for follow-ups; after 30 minutes idle it starts a new one. The current date goes in the prompt, never in the system prompt, so the cached prefix stays stable.

### Tool layer

Each tool is a Zod schema plus a handler, served in-process with `createSdkMcpServer()`. Handlers get typed clients; API keys stay in these clients and never appear in tool results.

Read tools: `sonarr_search_library(term)`, `sonarr_lookup(term)`, `sonarr_queue()`, `sonarr_history(limit)`, the same four for Radarr, `docker_list_containers()`, `docker_list_stacks()`, `read_notes()`. Results are trimmed: titles, years, IDs, states, counts. Overviews are cut to 200 characters.

Propose tools (they change nothing):
```
propose_add_show({ tvdbId })        propose_add_movie({ tmdbId })
propose_remove_show({ seriesId })   propose_remove_movie({ movieId })
propose_restart_container({ name }) propose_update_container({ name })
propose_restart_stack({ stack })    propose_update_stack({ stack })
```
Each one validates against live data (the ID resolves, the container exists, the stack is allowlisted), fills defaults from config (quality profile, root folder), creates a pending action, and asks the core to send the readback. It returns to the model: "Waiting for the owner. Do not ask again." A second proposal while one is pending returns an error.

`start_web_task({ instruction })` records the instruction for the core and returns "The web answer will be sent to the owner directly."

### Pending actions and executor

```
PendingAction { id, kind, params, readback, createdAt, expiresAt, state }
interface PendingActions {
  propose(kind, params): PendingAction      // fails if one is pending
  current(): PendingAction | undefined
  confirm(id, at): PendingAction | Error    // pending -> confirmed, once
  cancel(id, reason): void
}
interface Executor { run(action: PendingAction): Promise<ExecResult> }
```

The executor calls the Sonarr and Radarr write endpoints and the runner's write operations. Only the confirmation intercept calls `Executor.run`. A lint rule forbids tool modules from importing the executor.

### Runner (separate container)

HTTP on the control network, bearer secret, one operation at a time:
```
GET  /containers        GET  /stacks
POST /containers/:name/restart      POST /containers/:name/update
POST /stacks/:stack/restart         POST /stacks/:stack/update
```
Stacks are folders under `/volume1/docker/dockge/stacks/`, mounted read only at the same path. The allowlist comes from config; the assistant's own stack and Dockge are never on it. Update means `docker compose pull` then `docker compose up -d` in that folder (for one container: with that service name). Restart of a container uses the Docker API; restart of a stack uses `docker compose restart`. Each call has a timeout (5 minutes for update) and returns per-container results and a short, sanitized error text.

### Browser and egress proxy

Playwright MCP container, headless Chromium, `--isolated`, `--idle-timeout`, `--proxy-server` set to the egress proxy. Chromium starts on the first browser tool call and closes when idle. The egress proxy refuses private and Docker address ranges.

### Notes, audit log, config

- **Notes:** `/volume1/docker/nas-assistant/data/notes.txt`, mounted read only, read at the start of each session. Not in git.
- **Audit log:** `audit.jsonl` next to it, one JSON line per event: inbound message (text), tool call (name, args, duration, result size, error), pending action changes, confirmation messages, executor results, usage per request. Rotated at 10 MB, 5 files kept.
- **Config:** a git-ignored file with owner ID, service URLs, model IDs, allowlists, add defaults, limits. A committed example file documents every key. Secrets are separate (see research D8).

## Confirmation state machine

```
              propose (code validates, sends readback)
   (none) ----------------------------------------------> PENDING
                                                           |  |  |  |
   owner says exactly "yes" before expiresAt  -------------+  |  |  |
        -> CONFIRMED -> EXECUTING -> DONE | FAILED            |  |  |
   owner sends anything else, or /stop  ----------------------+  |  |
        -> CANCELLED                                             |  |
   120 s pass  ---------------------------------------------------+  |
        -> EXPIRED (owner told, nothing changed)                     |
   process restarts  -------------------------------------------------+
        -> gone (memory only, nothing changed)
```

Rules, each covered by a test:
- "Yes" means the message text, trimmed, lowercased, with one trailing "." or "!" removed, equals `yes`. "Yeah", "yes please", "ok" cancel.
- Only an Inbound from the channel can confirm. Agent output is sent out and never fed back into `handle`.
- The expiry is checked by clock when "yes" arrives, not only by the timer.
- PENDING to CONFIRMED happens once; a second "yes" does nothing.
- One pending action at a time. A new proposal while one is pending is refused.
- After a cancel, the message is treated as a new request, unless it was "no", "cancel" or "/stop".
- The readback is built by code from `params` after validation, never from model text. If a proposal happened in a turn, the model's final text is dropped so the owner sees only the readback.

What the model can do: call read tools, call propose tools, call `start_web_task`, write its reply. What it cannot do: run an action, confirm, see or change pending actions, send messages other than its reply, see secrets, use a shell, files or arbitrary Docker commands.

## Data flow for three example requests

**"Is Severance in Sonarr? When is the next episode?"**
Telegram, owner filter, core (no pending action), queue, home agent on Haiku. It calls `sonarr_search_library("Severance")`, which returns ID, status and next airing. The model writes two sentences; the core sends them. Expected 3 to 6 seconds, mostly agent start and one model round trip.

**"Restart the media stack."**
Home agent calls `docker_list_stacks()`, matches "media" to `media-center`, then `propose_restart_stack({ stack: "media-center" })`. The tool checks the allowlist, reads the stack's containers from the runner and stores the pending action. The core sends: "Restart stack media-center (sonarr, radarr, prowlarr, qbittorrent, sabnzbd, jellyfin, seerr). Reply yes within 2 minutes." The owner replies "yes". The intercept confirms, the executor calls `POST /stacks/media-center/restart`, the runner runs `docker compose restart`, and the core sends "Done: 7 containers restarted in 38 s." Every step is in the audit log. The next home turn gets a note that this happened.

**"Find a sushi place that delivers to me and show me the menu."**
Home agent calls `start_web_task("Find sushi restaurants that deliver to the owner's area; give the best match and its menu.")` and replies "Looking it up, this can take up to a minute." The core then runs the web agent on Sonnet with the delivery area and food preferences. It uses `WebSearch`, then browser tools; Chromium starts and its traffic leaves through the egress proxy. The agent returns a short answer and the menu as a detail block. The core sends the answer, then the menu as a separate message. The home agent only gets the note "web task done: <instruction>". Expected 20 to 60 seconds.

## Threat model

Assets: the NAS and its media, root on the Docker host (through the socket), API keys, the Telegram and Claude tokens, the owner's notes, the plan's usage.

- **Strangers message the bot.** Dropped by the owner filter before any processing.
- **Prompt injection from web pages.** The web agent has no NAS or write tools, and its output goes to the owner, never to the home agent (ADR 0004). The browser cannot reach the LAN (ADR 0006). Remaining risks: a page misleads the owner (wrong menu, fake shop) or tries to exfiltrate what the web agent knows. Mitigation: the web agent gets only the delivery area and preferences, never a full address or phone number; no logins or saved passwords exist in the browser; the prompt says not to submit forms.
- **Prompt injection from Sonarr and Radarr metadata.** Titles and overviews come from TVDB and TMDB and reach the home agent. At worst the model proposes a wrong action. Mitigation: trimmed tool results, one concrete action per proposal, readback written by code, plain "yes" needed.
- **The model tries to approve itself.** It writes "yes", claims the owner agreed, or calls a tool that does not exist. There is no path from model output to the executor (ADR 0003). Tests script each attempt.
- **A dependency in the core is compromised.** It gets the tokens and the runner secret, but the runner allows only restart and update of allowlisted stacks. Mitigation: lockfile, few dependencies, `npm ci`, pinned images.
- **The browser container is compromised.** It can reach the internet through the proxy and nothing else; the core listens on no port; the runner is on another network.
- **The runner secret leaks.** Same limit: fixed operations on allowlisted stacks.
- **The owner's Telegram account is taken over.** The attacker becomes the owner. Out of scope; the owner should turn on Telegram two-step verification.
- **Runaway usage.** `maxTurns`, `maxBudgetUsd`, a daily request cap, and rate limit warnings to the owner.
- **The assistant restarts itself mid-operation.** Its own stack is never on the allowlist.

## Failure handling

- **Claude token expired or revoked** (SDK error `authentication_failed`): the owner gets "Claude sign-in expired: run `claude setup-token` and replace the secret." The health check reports degraded. The token's issue date is in config, and the assistant reminds the owner 30 days before one year has passed. Switching to an API key is a config change plus restart.
- **Plan usage limit reached:** the owner gets the reset time; no retries until then.
- **Sonarr, Radarr or runner unreachable:** the tool returns an error result; the model says what failed. An executor failure marks the action FAILED and reports the error text.
- **Browser or proxy down:** the web task fails fast with a clear message; Docker restarts the unhealthy container.
- **Timeouts:** 45 s for a home request, 120 s for a web task; the query is aborted and the owner told.
- **Telegram errors:** polling reconnects with backoff; failed sends are retried a few times, then logged.
- **Core crash:** Docker restarts it. Pending actions are gone, which is safe. On start the core sends "I restarted" if the last shutdown was not clean.

## Memory budget

Estimates, to be replaced by measurements in slice 0 and slice 6.
- Core Node process (grammY, clients, tool layer): about 80 MB.
- Claude subprocess while a request runs: 150 to 300 MB (unknown, measured first). After a request the core pre-warms one home agent process with `startup()` for 10 minutes to save start time. It is stopped before a web task starts.
- Runner (Node): about 50 MB.
- Browser container idle (Playwright MCP server, no Chromium): about 80 MB. With Chromium during a web task: plus 200 to 400 MB.
- Egress proxy: about 20 MB.

Idle: about 250 MB. Peak during a web task (one agent process plus Chromium): about 0.9 to 1 GB. Only one agent process runs at a time. If slice 0 shows the agent process is much larger, the warm period is dropped first, then the browser container is stopped between tasks by the runner.

## Slice plan

Each slice ends with all automated checks green in CI and the manual check done on the NAS.

**S0. Skeleton and measurements.** Repo with TypeScript, Vitest, lint (including the executor import rule), CI, image build to GHCR, compose file with the core only. A spike runs one Haiku and one Sonnet query on the NAS with the setup token.
Automated: lint, type check, an empty test suite pass in CI. Manual: RAM and start time of the agent process recorded in `docs/research.md`; Haiku 5.5 confirmed on the owner's plan.

**S1. Telegram channel and owner lock.** TelegramChannel, Core queue, ScriptedAgentRunner echo.
Automated: owner filter tests (stranger, group chat, edited message, channel post, wrong chat ID). Manual: the bot answers the owner and ignores a second account.

**S2. Home agent with Sonarr and Radarr reads.** Clients, read tools, ClaudeAgentRunner, audit log, notes.
Automated: contract tests against recorded responses from the owner's instances; scripted-runner tests; one SDK test against the fake Messages API that shows built-ins are absent and a disallowed tool is denied. Manual: "is X in Sonarr", "what is downloading".

**S3. Runner and Docker reads.** Runner service, control network, container and stack list tools.
Automated: runner tests with a fake command executor (name validation, allowlist, path tricks such as `../`). Manual: "which containers are running".

**S4. Confirmation core and Sonarr/Radarr writes.** PendingActions, intercept, Executor, propose tools for add and remove.
Automated: state machine tests with fake timers; fake-model attack scripts (self "yes", fake confirm tool, double proposal, late "yes", "yeah"); the same flow through the real SDK against the fake Messages API. Manual: add and remove a test show; let one expire; answer "ok" and see it cancelled.

**S5. Container and stack writes.** Propose tools and runner write operations for restart and update.
Automated: executor and runner tests with the fake command executor. Manual: restart one container, restart the media stack, update one container.

**S6. Web tasks.** Browser and proxy containers, web profile, `start_web_task`, detail messages.
Automated: scripted web flow; prompt-injection set run with the scripted runner (pages that order writes, claim to be the owner, ask for notes). On the NAS: isolation test from inside the browser container (NAS IP, router, a LAN device and the Docker gateway fail; a public site works). Manual: the sushi request; peak RAM recorded.

**S7. Operations.** `/usage`, rate limit warnings, token expiry reminder, health checks, log and audit rotation, memory limits, backup of the data folder.
Automated: tests for usage messages and rotation. Manual: a small injection set against the real models; restore test of the notes file from backup.

## Open questions for the owner

1. Which quality profile and root folder should new shows and movies use, or should the assistant ask each time?
2. "Remove a show or movie" keeps the files on disk. Is that right, or should it also delete them?
3. Which stacks may it restart and update? Proposal: all Dockge stacks except its own, Dockge, Vaultwarden and Tailscale.
4. Should the notes hold only the delivery area (postcode or district), not the street address? Proposal: area only.
