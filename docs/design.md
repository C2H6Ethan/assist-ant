# Design: assist-ant

Status: fourth draft, 2026-12-19. Terms follow `GLOSSARY.md`. Decisions and sources are in `docs/research.md` (D1 to D26) and `docs/adr/` (0001 to 0017). The third draft added connectors (ADR 0011), the Dashboard (ADR 0012), approval tiers (ADR 0013) and milestones (D20). The fourth draft turns the project into a platform-neutral harness: the core knows nothing about media or Docker (ADR 0014), it installs natively on a Mac, a PC or a Raspberry Pi as well as on a NAS (ADR 0015), and voice is a set of plug-ins that starts with a browser Talk page (ADR 0016). The first install and test machine is still a UGREEN NAS.

## Goals

- The owner talks to the assistant by voice, first on a browser Talk page, later through speakers and microphones they connect on the Dashboard, one set per room (ADR 0016). Telegram text is the development and test channel.
- Read actions run at once. Write actions run only after a confirmation the model cannot give, enforced in code, with a tier that fits the risk (ADR 0013).
- A web page can never cause a write action, an owner fact or a skill.
- Code hardcodes only safety limits. The model works out everything else from live data and the owner's words (ADR 0008).
- The core is a harness: it knows nothing about media or Docker. Capabilities come as connectors, data checked and run by a fixed core, never code written by the assistant (ADR 0011, 0014). ~~The Sonarr and Radarr tools are connector 1, built in.~~ Superseded: they are a catalogue connector and the CI reference connector, not in the image.
- Setup needs no file editing: the Claude account, connector keys and connector choices are set on a small web Dashboard (ADR 0012).
- The assistant remembers owner facts and learns know-how as skills, fed only by the owner's own words or structured data (ADR 0009).
- Anyone can run their own instance on a NAS, Mac, Windows PC or Raspberry Pi with their own Claude credential, including a person without git or command-line knowledge (target, see `README.md` and ADR 0015). Every platform keeps the same five promises ("Platforms and what is promised").
- Simple requests answer in a few seconds; web tasks in 20 to 60 seconds.
- The whole assistant fits in about 1.5 GB of RAM at peak on the NAS (raised from 1 GB with the windowed browser), with the browser running only on demand. This is optimistic until S1 measures it (the Agent SDK hosting page calls 1 GiB per agent a reasonable starting point). Minimums for other platforms are published only after measuring.
- Every slice is tested automatically (fake model, fake APIs) and by hand on the real NAS.

## Not in scope for now

- Logging in to websites, buying things, filling in forms. Payment ideas are in `docs/ideas.md`.
- Shell, file editing or arbitrary Docker commands for the agent. Skills and connectors never run code.
- Updating the assistant's own stack from chat.
- More than one owner per instance. Model providers other than Anthropic. Connectors that carry code (ADR 0017).
- Connectors that need OAuth (calendar and mail come later as connectors, see the roadmap), the signed catalogue, generated connectors and MCP containers (later milestones, see the roadmap).
- ~~New write powers from chat or voice: they arrive only as reviewed code through git.~~ Superseded by ADR 0011: the owner installs connectors and enables write operations on the Dashboard.

## The safety line: what code fixes, what the model decides

Code fixes the **fixed core**, which the assistant can never change: the channel and owner filter; the confirmation state machine, the tier table and the executor with its lint boundary; the confirmation renderer, including the raw-request mode; the connector engine and HTTP executor (schema checks, host binding, signature checks, untrusted fields and taint, egress rules); the secret store and secret injection; which tools each profile gets (`tools: []`, the deny hook); provenance checks for memory and skills; the scheduler; budgets and caps; the audit log; the Dashboard; and two seams, the platform adapter and the audio devices. Host control (restarting services) is not in the core: it is a tier 0 connector with reviewed code (ADR 0015).

The model decides what the owner means and which live object fits. Code never interprets the owner's wording: no alias tables, no keyword rules. Examples:
- "Download this in 720p": the model reads the quality profiles and picks the one whose allowed qualities match. If none fits, it asks. It never invents a profile.
- "The media stack": the model matches the words against the live stack list. If two could fit, it asks.
- "Remove it but keep the files": the model sets `deleteFiles: false`.

If something is unclear or missing, the assistant asks one short question. It never guesses a write.

## Architecture overview

```
 Owner: Talk page / Room speaker / HA Assist / Telegram (development)
                    | utterances, authenticated
                    v
 +----------------------------- core ------------------------------------------+
 |  Channels (owner filter) --> Core --------------------> AgentRunner          |
 |                               | confirmation intercept   | home (Haiku)      |
 |                               | tier table, queue        | web (Sonnet)      |
 |                               v                          | reflect (Haiku)   |
 |                        PendingActions <-- tools <-------- claude subprocess  |
 |                               |           (connector_read, connector_propose, ...)    |
 |                               v                |                            |
 |                           Executor        Connector engine --> HTTP to the hosts  |
 |  MemoryStore  SkillStore   |              (host binding, each connector names    |
 |  AuditLog  Scheduler       |               secret store,  (any service)     |
 |  Platform adapter          |               taint)                           |
 |  Audio devices (rooms)     |                          Dashboard API              |
 +------|---------------------|-------------------------|---------------------+
        | sandbox backend     | host-control connector       | Dashboard (setup pages
        v                     v (optional, off)         |  script-free; Talk
   browser (Playwright)   Docker runner, systemd, ...   v  page own origin)
   in Docker or srt            |                    loopback port <-- tray helper
        |                      v                    or Tailscale Serve
        v                 host services
   egress proxy --> internet
```

On the Docker install the core is the only container on the normal LAN network; the runner, the browser and the Dashboard each sit on their own internal network. On a native install the same parts run as the app's processes, and isolation comes from the platform adapter (see "Platforms and what is promised"). The core listens on one port for the Dashboard and the Talk page. ~~The core listens on no port.~~ (Superseded by ADR 0012.) Voice front ends (satellite, Home Assistant) connect over an authenticated websocket or a shared-secret endpoint; where it listens is decided after the S1 spike.

## Components

Signatures are pseudo-TypeScript to show shape, not final code.

### Channels

```
interface Channel {
  name: "telegram" | "talk" | "voice"
  start(onInbound: (msg: Inbound) => void): Promise<void>
  send(msg: Outbound): Promise<void>
}
Inbound  { channel, text, receivedAt, room?, conversationId?, readbackEndedAt? }
Outbound { kind: "reply" | "detail" | "confirmation" | "status", text }
```

- **TelegramChannel** (development and tests): grammY with long polling. Its first middleware drops every update unless the sender ID and the private chat ID equal the owner ID and it is a new text message. Dropped updates get no reply and one log line. `detail` messages are split at Telegram's 4096 character limit.
- **TalkChannel** (the first voice interface): a browser or phone page with push-to-talk. Speech to text and text to speech are chosen on the Rooms and audio page (ADR 0016). It authenticates with the owner's Dashboard session.
- **VoiceChannel** (Room speaker, Home Assistant, later outputs): audio devices grouped in rooms; an input gives utterances with timestamps, an output reports when playback started and ended. A room cannot tell who is speaking, so whoever is in it counts as the owner; the approval tiers account for that. Long results are spoken as a short summary. Still to build with voice (2026-12-20): an answer that arrives later (a web task) is spoken in the room that asked, so a message must carry where it goes, which it does not yet; a link is not read out, the assistant offers to send it to a messaging way instead. The interfaces and the build order are in ADR 0016. Home Assistant Assist is one plug-in; whether it passes the conversation ID and playback end is checked in the S1 spike only if that plug-in is built.

### Core

For each inbound message, in order:
1. If a pending action exists, the confirmation intercept decides (see Confirmation). A confirming reply never reaches the agent.
2. Commands handled by code, never by the model: `/stop`, `/usage`, `/memory`, `/skills`, `/connectors`, `/undo`, `/new` (start a new conversation). On voice the same commands exist as fixed phrases.
3. Text that looks like a secret is refused with a pointer to the Dashboard, before the model sees it.
4. Otherwise the message joins a queue. One agent process runs at a time; at most 3 requests wait.

The core starts the home agent for each request. If the home agent called `start_web_task`, the core runs the web agent after the home turn ends and sends its answer. A scheduler runs the nightly reflection job and the owner's scheduled tasks (see "Scheduled tasks" in S14).

### Agent runner and profiles

```
interface AgentRunner {
  run(req: { profile: "home" | "web" | "reflect", prompt: string, sessionId?: string,
             signal: AbortSignal }): Promise<AgentResult>
}
AgentResult { text, sessionId, toolCalls, usage, costEstimate, error? }
```

ClaudeAgentRunner uses the Agent SDK `query()`; ScriptedAgentRunner is the test double. Shared options: `tools: []`, `settingSources: []`, auto memory off, `permissionMode: "dontAsk"`, our tools by full name in `allowedTools`, a `PreToolUse` deny hook with `onFailure: "block"` that also writes the audit log, a `PostToolUse` hook, explicit `env`, `maxTurns`, `maxBudgetUsd`. The SDK's skills feature stays off (D2, D11).

- **Home profile:** default `claude-haiku-5-5`, effort `low`, 10 turns. Tools: connector tools (including any enabled host-control connector), `start_web_task`, memory and skill tools, `request_connector_change`, `save_draft`. System prompt: role, rules, the connector operation index, the skill index, the owner facts.
- **Web profile:** default `claude-sonnet-5-5`, effort `medium`, 60 turns, 5 minutes. Playwright MCP and `WebSearch` only. It sees only the instruction from the home agent.
- **Reflect profile:** default `claude-haiku-5-5`, effort `low`, 15 turns, own budget. Three skill tools only.

Sessions: one per profile, resumed for follow-ups, new after 30 minutes idle or `/new`. The indexes and facts are read once at session start so the cached prompt prefix stays stable.

### Connector engine and tools

A connector is a manifest (ADR 0011): hosts, auth type, secrets bound to hosts, read operations (path template, parameter schema, fields to keep, untrusted fields), write operations (validation lookups, confirmation template, risk level, destructive values), optional skill text. Trust tier 0 connectors (reviewed code, such as host control) ship with the app; tier 1 comes through the catalogue (the arr connector is one); generated drafts come later.

```
connector_read({ connector, op, params })                    // runs a read operation
connector_propose({ connector, op, params, impactNote? })    // creates a pending action
request_connector_change({ change, connector, op?, ownerQuote })  // install, remove, enable, widen: tier 3
```

The engine, for every call:
- checks params against the schema and fills the path template; refuses an operation that is off;
- injects the connector's secrets only into requests to the hosts they are bound to; the model never sees a secret;
- egress rules: resolves the host, refuses any address that is not one of the connector's named hosts when it is on the LAN, always refuses link-local and cloud metadata addresses, connects to the checked address, follows no redirect to another host; internet calls also go through the egress proxy where possible (D15, unverified);
- keeps only the declared fields, removes any field whose name looks like a key, password, secret or token, and caps results at 8 KB;
- marks the session tainted when an untrusted field is returned; adds an evidence reference (`r1`, `r2`, ...) to structured results of tier 0 and tier 1 connectors.

**Manifest language** (ADR 0014). Besides operations, a manifest can declare: lookups whose results get names; parameter rules that point into lookups ("`profileId` must be one of `qualityprofiles[].id`"); confirmation templates that read lookup fields; a small fixed filter set (bytes to GB, name by ID, join, date); and destructive query parameters such as `deleteFiles`, which are fixed and explicitly marked, so the model cannot leave them out.

**The arr connector** (tier 1, catalogue, the CI reference connector because it is the hardest declarative case). It is not in the image. Reads are the allowlisted GET paths from the official OpenAPI files (library, lookup, queue, history, calendar, profiles, root folders, tags, languages, custom formats, status, disk space). The denylist (`/api/v3/config/host`, indexer, download client, notification and import list endpoints) stays a CI test on the manifest. The `overview` field is untrusted and cut to 500 characters. Writes: add and remove show or movie, with lookups for IDs, profile, root folder and tags, and `deleteFiles` and the exclusion flag always sent (the API defaults are the opposite). Facts are in D12. The connector engine itself is built against a small non-media test connector.

**Host control** is a platform-specific tier 0 connector with reviewed code, off until enabled on the Dashboard, with the same tiers and the refuse-own-stack rule (ADR 0015). The Docker connector comes first and offers `docker_list_containers()`, `docker_list_stacks()` and the four `propose_restart_*` and `propose_update_*` tools for containers and stacks, validated against the live list; systemd next, others on demand.

A failed check returns the valid choices, so the model can pick again or ask. On success a pending action is stored, the confirmation goes out, and the tool returns "Waiting for the owner. Do not ask again."

`start_web_task({ instruction })` records the instruction for the core. Code checks it for sensitive facts first (see Memory).

`request_connector_change` needs an owner quote from the current message, checked like a memory quote, so outside text cannot start an install. It creates a tier 3 pending action that the Dashboard shows. `save_draft` writes a code suggestion into a drafts folder that no profile reads; a developer reviews it.

### Confirmations

Code builds every confirmation from validated parameters and live data, never from model text. Voice examples:
- Tier 1: "Add Severance, 2022, to Sonarr in HD-720p, folder tv, all episodes, search now. Shall I?"
- Tier 2: "I will delete Severance and its 24 episode files, 61 GB, from disk. Say 'delete it' to confirm."
- Tier 2 with an impact note: "I will restart the stack tailscale. Note from the assistant: this is your remote access path. Say 'restart all' to confirm."

On Telegram the same text ends with "Reply yes within 2 minutes." For connectors, the confirmation comes from the manifest template filled by code. For generated connectors it also shows the raw request built by code: method, host, path and key fields.

Impact notes are the model's judgment (optional, at most 200 characters, shown on their own labelled line, never merged into the action text). A note raises the action to at least tier 2. What matters is learned from owner facts and skills, for example "Tailscale is the owner's remote access".

### Pending actions, tiers and executor

```
PendingAction { id, kind, params, confirmation, tier, confirmVia, phrase?, createdAt, expiresAt, state }
interface PendingActions {
  propose(kind, params): PendingAction             // fails if one is pending
  current(): PendingAction | undefined
  confirm(id, at, via): PendingAction | Error      // pending -> confirmed, once; via must be allowed
  cancel(id, reason): void
}
interface Executor { run(action: PendingAction): Promise<ExecResult> }
```

The tier comes from the code table (ADR 0013); for connector writes it is the higher of the manifest's risk level and the code floor (destructive value, generated connector or impact note: at least tier 2). `confirmVia` lists the channels allowed to confirm: voice and Telegram for tiers 1 and 2, the Dashboard or a Telegram button for tier 2 in strict mode, the Dashboard only for tier 3. Only the confirmation intercept and the Dashboard's approve call reach `confirm`, and only `confirm` leads to `Executor.run`. A lint rule forbids tool modules from importing the executor.

### Docker host-control connector (Docker installs only)

The old runner (ADR 0005, 0007) now sits behind the Docker host-control connector: a container on the control network with a bearer secret, one operation at a time (`GET /containers`, `GET /stacks`, `GET /usage`, `POST /containers/:name/restart|update`, `POST /stacks/:stack/restart|update`). It accepts any stack in the stacks folder and any container Docker reports, and refuses its own stack (found by its `com.docker.compose.project` label) and names it cannot find. Update is `docker compose pull` then `up -d`; 5 minute timeout.

### Browser and sandbox

Playwright MCP, `--isolated`, `--idle-timeout`; in the Docker backend Chromium has a window on a virtual screen (research.md D6), the other backends were only measured headless. The platform adapter picks the sandbox backend (ADR 0006, 0015): Docker (own container on an internal network, `--proxy-server` set to smokescreen, which refuses private and Docker ranges) or, on a Mac, our own Seatbelt profile with a filtering proxy (measured in S1, M5; srt's ready-made profile only gives a network fence there, M3), or Anthropic's `srt` elsewhere (beta; Windows alpha; on Linux Chromium needs `allowNestedUserNamespaces`, which weakens it; private LAN ranges added to `deniedResolvedAddresses`). A start-up self-test shows on the Dashboard that browser requests to the LAN, the router and the host fail. If no backend works, web tasks are OFF and the Dashboard says why.

### Dashboard

Mainly for setup (ADR 0012): a plain Connect Claude page (steps for `claude setup-token`, a field for the token, a separate Console API key field; no claude.ai login, D19), installing and reviewing connectors with a permission summary built by code, a connector gallery (needs the signed catalogue), one write-only field per connector secret (shown again only as the last 4 characters), approvals for tier 3 and strict-mode tier 2, read-only views of facts, skills, the last 200 audit entries and usage, a backup button, and the sandbox self-test result. Two pages are new:
- **Talk page:** JavaScript for push-to-talk, on its own path or origin with `script-src 'self'`, no secrets, sends text to the core like a channel.
- **Rooms and audio page:** every audio input and output with machine, type and online state; a room picker; a play-test-sound button and live mic level; a calibration button that plays a tone and measures whether and when the chosen microphone hears it; speech engine choice with a plain line on privacy and cost; push-to-talk or wake word.

The setup pages stay plain HTML forms with no JavaScript and no keys of their own, CSP `script-src 'none'` and `frame-ancestors 'none'`. The first person to open the Dashboard creates the login (username and password, like Sonarr and Radarr; the tradeoff is accepted for a home network, decided 2026-12-19); it works on `localhost`, and Tailscale Serve (checking `Tailscale-User-Login`) is the optional way to reach it from a phone over HTTPS. The core accepts from the Dashboard only: read views, create a proposal, approve or deny by action ID, set a secret, turn strict mode on, make a backup. CSRF token, `Sec-Fetch-Site` and `Origin` checks, escaped text. Updates are a notice and a Dashboard-only tier 3 button: Docker through a separate `updater` container (digest-pinned images, backup, rollback on a failed health check), native from the tray helper, both outside the agent's reach (research D27). It must look clean, professional and simple (design brief and mockups first, see S7).

### Memory: owner facts

A small human-readable file `facts.md`, one fact per line: key, text, saved date, optional review date, and a label `shareable` or `sensitive` (code stores `sensitive` when the model is unsure).

```
save_fact({ key, text, ownerQuote, reviewAfter? })    forget_fact({ key, ownerQuote })
```
- Code checks that `ownerQuote` appears in the owner's current message (at least 10 characters or the whole message). A quote from a tool result, a web answer, an older message or the model's text fails.
- On Telegram saving is silent. On voice the quote proves only that the words were heard, so saving or forgetting is a tier 1 action ("Remember that your delivery area is Kreis 4. Shall I?").
- A tainted session cannot forget; the assistant asks the owner to say it again after `/new`. It can save if a second model agrees the wording says what the owner said, else only the owner's sentence letter for letter; never shareable (ADR 0009, amendment).
- Caps: 60 facts, 200 characters each. Secret-like text is refused. `/memory`, "forget X", the "What it knows" page (with Remove) and `/undo` keep it visible and reversible.
- Worth keeping: stable facts that change future answers (delivery area, tastes, default quality). Not worth keeping: one-off requests, anything live data can answer, secrets, other people's details.

**Sensitive facts.** Before a web task starts, code scans the instruction for the exact text of every `sensitive` fact and for personal data patterns (phone numbers, emails, card-like numbers, IBANs). On a hit the action is tier 2 ("I will give your street address to the web agent for this task. Say 'share it' to confirm."), for that task only. The web agent gets only the area or postcode by default.

### Skills: learned and authored know-how

Short SKILL.md-style files: `name`, `description`, `origin` (`learned`, `authored` or `connector`), `updated`, and for learned skills `version` and `evidence`. Our own loader renders an index into the system prompt; `read_skill` returns a body (D11).

- **Authored** skills (developer or owner) and **connector** skill text are read only. Connector skill text comes only from tier 0 and tier 1 connectors and goes away with its connector.
- **Learned** skills are written by the assistant into one folder only our code writes, during requests or by the reflection job.
- Validation: unknown frontmatter keys refused; name lowercase letters, digits and hyphens, at most 64 characters; description at most 200 characters; learned body at most 4 KB, authored 16 KB; at most 40 learned skills.
- Skills are guidance only. No skill can add a tool, grant a permission or change a cap, an allowlist, a tier or the confirmation logic.

```
save_skill({ name, description, body, evidence })     delete_skill({ name, evidence })     // home
reflect_save_skill({ name, description, body, evidence })   reflect_delete_skill({ name, reason })  // reflect
```
Evidence is a list of references issued in this session (structured results of tier 0 and tier 1 connectors, Docker tools, executor results) or owner quotes from the current message. A tainted session cannot write skills. Generated connector data and untrusted fields are never evidence. History: the old file goes to `skill-history/<name>/`, a line to `changes.jsonl`; ten versions kept; `/undo` reverts.

### Reflection job

Nightly, if idle, the reflect profile runs once on code-built input: owner messages, evidence tool results, proposals and executor results of the day, the learned skills and the authored index. Untrusted fields appear by name only and model replies are left out. At most 5 changes a night, within its budget; an owner request aborts it. Nothing it learns is announced in the chat (owner, 2026-12-20): the "What it knows" page marks what is new and offers Remove, and History lists every change from `changes.jsonl`.

### Audit log, config and secrets

- **Audit log:** `audit.jsonl`, one JSON line per event with an ID: inbound message, tool call, pending action change, confirmation (with channel and tier), executor result, memory, skill and connector change, Dashboard call, usage. Rotated at 10 MB, 5 files kept.
- **Config:** a git-ignored file with a committed example: owner Telegram ID (development), owner Tailscale login, service URLs, model IDs, paths, limits, schedule, time zone, strict mode default. No host path or personal detail in code; CI checks `src/`.
- **Secrets:** connector secrets and the Claude credential live in the core's secret store, each connector secret bound to its hosts, set on the Dashboard; until the Dashboard exists they are read from secret files. Compose secrets stay for bootstrap values: runner secret, Dashboard bearer secret, Telegram token (D8, D17).

## Confirmation

The confirmations exist so the owner knows something is about to change and means it. Keeping a TV, a guest or the speaker from confirming is a second, smaller aim.


| Tier | What | Voice | Telegram (development) | Dashboard |
|---|---|---|---|---|
| 0 | reads | none | none | none |
| 1 | reversible: add, remove keeping files, restart one container, facts by voice, undo | "yes" as the next reply, same room, about 15 s | "yes" within 2 min | no |
| 2 | hard to undo: delete files, update, restart a stack, impact note, sensitive fact to the web agent | the action phrase ("delete it") as the next reply, about 30 s | "yes" within 2 min | strict mode only, about 10 min |
| 3 | connectors, write operations, widening reads, secrets | may ask only | may ask only | Approve, about 10 min |

```
              propose (code validates, sets tier, sends confirmation)
   (none) ----------------------------------------------> PENDING
   allowed reply or Approve on an allowed channel, in time  -> CONFIRMED -> EXECUTING -> DONE | FAILED
   any other reply (tiers 1, 2), Deny, "cancel" or /stop    -> CANCELLED
   time passes                                              -> EXPIRED (owner told, nothing changed)
   process restarts                                         -> gone (RAM only, nothing changed)
```

Rules, each covered by a test:
- "Yes" means the text, trimmed, lowercased, one trailing "." or "!" removed, equals `yes`. The action phrase is matched the same way. "Yeah", "ok" or a "yes" to a tier 2 action cancel.
- Voice: the reply must come from the same room, after playback end plus the output's measured delay plus a quiet gap (half-duplex; outputs that do not report the end get a longer gap, ADR 0016). A tier 1 confirmation never contains "yes"; no confirmation contains another kind's phrase.
- A write proposed in a tainted session (after an email, a show overview or any untrusted field) is raised to at least tier 2, whatever its own tier. Code does this from the session's taint flag, not from the model.
- Only an inbound owner message or the Dashboard's approve call can confirm. Agent output is never fed back into the intercept.
- Expiry is checked by clock at confirmation time. PENDING to CONFIRMED happens once.
- One pending action at a time; a new proposal while one waits is refused, and the assistant says what is waiting.
- If a proposal happened in a turn, the model's final text is dropped so the owner hears only the confirmation.

What the model can do: call read tools, propose, use memory and skill tools within their checks, ask for a connector change, start a web task, reply. What it cannot do: confirm, see or change pending actions, see secrets, change the fixed core, connectors or tiers, run code.

## Data flow examples

**"Is Severance in Sonarr?"** (voice, with the arr catalogue connector installed) The channel hands over the text; the home agent calls `connector_read("arr-sonarr", "series", { term })` and answers in one sentence. Expected 3 to 6 seconds plus speech time.

**"Download The Bear in 720p."** The agent reads lookup, quality profiles and root folders, picks the profile that allows only 720p, and calls `connector_propose` for `add-show`. Code checks every ID and speaks the tier 1 confirmation. The owner says "yes"; the executor adds the show. The agent may then save a learned skill "720p here means HD-720p", citing the reference.

**"Delete Severance completely."** The agent proposes `remove-show` with `deleteFiles: true`. That value is destructive, so the action is tier 2: "I will delete Severance and its 24 episode files, 61 GB, from disk. Say 'delete it' to confirm." The owner says "delete it" within 30 seconds; a "yes" or anything else would cancel.

**"Find a sushi place that delivers to me."** The agent finds `delivery-area` in the facts and calls `start_web_task`. The web agent browses through the proxy; the answer goes straight to the owner, summarised by voice. The home agent only learns that the task ran. For a follow-up ("which is best?") code hands the web agent its earlier answers (ADR 0004).

**"Connect my Home Assistant."** (a connector, not the voice path) The agent calls `request_connector_change({ change: "install", connector: "home-assistant", ownerQuote })` and says "Open the Dashboard to finish." On the Dashboard the owner names the base URL, pastes the long-lived token into the write-only field, reads the permission summary and taps Approve. Write operations stay off until the owner turns each one on.

## Platforms and what is promised

Install paths (ADR 0015): the NAS or Linux server keeps the Docker Compose template; a Mac, Windows PC or Raspberry Pi gets a native install (an app folder with its own pinned Node and the SDK's bundled `claude` binary, a background service, a menu bar or tray helper). The platform adapter supplies the service manager, the secret backend (Keychain, Credential Manager, a 0600 file on Linux; unverified) and the sandbox backend (Docker, else `srt`, else web tasks OFF).

**Promised on every platform:** the model can never confirm its own write; every write shows a confirmation built by code; secrets never reach the model and go only to their bound hosts; web text never reaches write tools, memory or skills; the browser cannot reach the home network where the sandbox works, and web browsing stays off where it does not.

**Weaker on a plain PC:** a bug or compromised dependency gets the user's whole account; any local program can reach the loopback Dashboard; host service restarts need administrator rights.

## Threat model


Assets: the host machine and the data on it, root on a Docker host (through the socket, when the Docker connector is on), connector secrets, the Claude credential, owner facts and skills, plan usage, the owner's remote access.

Carried over from the second draft:
- **Strangers on Telegram:** dropped by the owner filter.
- **Prompt injection from web pages:** the web agent has no NAS, write, memory or skill tools; its output goes only to the owner; the browser cannot reach the LAN (ADR 0004, 0006).
- **Injection from Sonarr and Radarr metadata:** titles are structured data; overviews are untrusted and taint the session; every write is validated and read back by code.
- **The model approves itself:** no path from model output to the executor (ADR 0003); attack scripts test it.
- **A wrong delete:** tier 2 with the action phrase; the confirmation names the files and size.
- **Memory or skill poisoning:** quote and evidence checks in code; tainted sessions write no skills, and facts only as the owner's own sentence; caps, the "What it knows" page, `/undo`.
- **A redaction miss leaks a key:** fields kept by allowlist, secret-looking names removed, the arr denylist tested in CI, contract tests on recorded responses.
- **SDK behaviour changes:** pinned version and an SDK test against a fake Messages API on every upgrade.
- **A compromised dependency in the core:** it gets every secret the core holds and the runner secret; the runner still refuses its own stack and compose changes. Lockfile, few dependencies, pinned images.
- **Runaway usage:** turns, budgets, time limits, rate limit warnings (no daily cap, owner decision 2026-12-20).
- **The assistant restarts itself:** the runner refuses its own stack.
- **A reused copy leaks personal data:** nothing personal in git.
- **Allowlist creep:** widening reads is tier 3 on the Dashboard, at most one path a day, listed in the audit log.
- **Reflection job abuse:** three skill tools, a nightly change cap, a budget cap; every change versioned and undoable.
- **Unbounded growth:** caps on facts, skills, bodies and indexes; history limits; log rotation. A full store refuses new entries and the "What it knows" page says when one is nearly full.
- **Browser container compromised:** it reaches the internet through the proxy and nothing else.
- **Runner secret leaks:** same limit as a compromised core.
- **The owner restarts their remote access by mistake:** an impact note raises it to tier 2.
- **Subscription terms change:** switch to an API key on the Dashboard (ADR 0001).

New with connectors, voice and the Dashboard:
- **A poisoned catalogue connector:** entries are reviewed, pinned by commit and sha256 and signed; updates show the permission diff and need the owner's approval. Residual: a bad entry that passes review.
- **Connector skill text steers the model:** skill text is guidance only; validation, tiers and confirmations are code. Only reviewed connectors carry skill text.
- **A generated connector that lies** (says "read status" but deletes): read only at first; each write enabled alone on the Dashboard; its confirmation shows the raw request built by code next to the template; at least tier 2.
- **A key sent to an attacker host:** secrets are bound to hosts in code; hosts must match the base URL the owner named; no redirects to another host.
- **LAN pivot through the HTTP executor:** LAN addresses only for hosts the owner named for that connector; link-local and metadata addresses always blocked; the checked address is the one connected to.
- **Injection from emails and documents (the lethal trifecta):** body fields are untrusted and taint the session, so nothing from them persists. Connectors that send or pay do not exist yet; when they do they are tier 2 at least. Decided: a write proposed in a tainted session is at least tier 2 (ADR 0013), so a stray "yes" cannot confirm it.
- **An install pushed by outside content:** `request_connector_change` needs an owner quote from the current message, and installs are confirmed on the Dashboard only.
- **Approval fatigue:** reads and reversible writes need little; the action phrase names what is done; tier 3 is rare; standing approvals come only later and never for delete, send or pay.
- **Long-lived OAuth refresh tokens:** no OAuth connectors for now; later they sit in the secret store, bound to their hosts, removable on the Dashboard.
- **The core holds more secrets:** accepted until the credential-injecting proxy (later milestone) takes them out of the core.
- **Dashboard compromise:** it holds only the bearer secret; the core accepts five kinds of call; every call is audited; a passkey re-check for tier 3 is planned.
- **CSRF, XSS, clickjacking:** CSRF token, `Sec-Fetch-Site` and `Origin` checks, no state change on GET, escaped text, no JavaScript, `frame-ancestors 'none'`.
- **Tailscale header spoofing or account takeover:** the port is loopback-only, so only Serve sets the header; a host process on the NAS could still reach it (accepted). A taken-over Tailscale account becomes the owner on the Dashboard; turn on two-factor sign-in.
- **A TV, a guest or the speaker says "yes":** tier 1 only, reversible, 15-second window. Tier 2 needs the action phrase; half-duplex stops the speaker confirming itself. Residual: someone in the room who knows the phrase.
- **The core runs as the user on a PC:** a bug or bad dependency reaches the whole account. Accepted and stated at install; the five promises still hold.
- **Local programs reach the loopback Dashboard:** the setup login and session cookie limit who is owner, not who can send requests; CSRF and origin checks apply on localhost too. Residual: malware on the same account.
- **`srt` is beta, Chromium needs a weaker setting on Linux, and nothing audits it:** the start-up self-test is the check; web tasks go OFF if it fails.
- **Delayed outputs and self-confirmation:** AirPlay and Bluetooth delay playback end; the measured delay plus a longer gap apply, and calibration measures it (ADR 0016).
- **The Siri route:** trusts the iPhone and has no room identity; it is never the main path.
- **Browser speech sends audio to the browser maker's server:** the browser decides; the Talk page and the Rooms and audio page say so; a local engine is the alternative.
- **A non-technical user needs an Anthropic Console account with billing:** a cost and a barrier; the README says it.
- **Reviewed protocol bridges and, later, adapters with code:** bridges grow the fixed core; a QuickJS sandbox would be unaudited (ADR 0017).
- **Telegram account takeover:** the attacker becomes the owner on the development channel; turn on two-step verification.

## Failure handling

- **Claude credential expired or revoked** (`authentication_failed`): the owner hears or reads "Claude sign-in expired, open the Dashboard to reconnect." A reminder comes 30 days before a one-year token ends.
- **Plan usage limit reached:** the owner gets the reset time; the reflection job skips that night.
- **A connector host or the runner unreachable:** the tool returns an error; the model says what failed. An executor failure marks the action FAILED and reports the error.
- **A connector manifest fails its schema or signature check:** the connector stays off, the Dashboard shows why, the owner is told once.
- **A secret missing for a connector:** its operations return "not connected, set the key on the Dashboard".
- **Dashboard down:** voice and Telegram keep working; tier 3 actions cannot be confirmed; strict-mode tier 2 falls back to the Telegram button if set up.
- **A speech engine or a voice device down:** voice on that room stops; the Talk page, Telegram and other rooms still work.
- **Browser or proxy down, or the sandbox self-test fails:** the web task fails fast or web tasks are OFF with the reason on the Dashboard; Docker restarts the container.
- **Broken skill, facts or connector state file:** skipped with a warning; the last good version stays in history.
- **Timeouts:** 45 s for a home request, 5 minutes for a web task, 5 minutes for the reflection job. A web task runs beside the chat and is asked to answer before its limits (research.md, deep web search).
- **Core crash:** Docker restarts it; pending actions are gone, which is safe; "I restarted" is sent if the shutdown was not clean.

## RAM budget

Estimates, to be replaced by the S1 measurements.
- Core Node process (channels, connector engine, stores): about 90 MB. Connectors are data in the core and add little.
- Claude subprocess while a request runs: 150 to 300 MB; one warm process kept for 10 minutes after a request.
- Runner: about 50 MB. Egress proxy: about 20 MB.
- Dashboard: 30 to 60 MB.
- Browser container: about 120 MB idle (measured, process sizes added up); up to about 900 MB while browsing.
- Later, MCP containers (tier 3): started on demand with a memory cap, never more than one at a time.
- Speech-to-text: browser or cloud costs no local RAM; local whisper.cpp base needs about 388 MB and small about 852 MB (its README), on top of the above. Per-platform minimums are published only after S1 measures them.

Idle: about 300 MB. Peak during a web task: about 1.5 GB (the browser alone reached about 900 MB). If the agent process is much larger, the warm period goes first.

## Roadmap: one product in milestones

The product is built once, in slices ordered by risk (D20). Each slice leaves a usable system and ends with all checks green in CI and a manual check on the NAS. The safety slices (S5, S6) come before anything that lets the assistant write its own files (S10 to S12).

**Milestone "Answers" (S0 to S4)**
- **S0. Skeleton** (done): repo, checks, CI, image, compose file, config loader. Plain Node; the Docker image stays the NAS install and the CI artefact.
- **S1. Spikes (done 2026-12-19; results M1 to M6 in `docs/research.md`).** Go on all: agent about 230 MB on the NAS and Mac, `setup-token` works in a container; Mac browser isolation needs our own Seatbelt profile (M3, M5); speech-to-text `small.en` with the phrase hint gets 30 of 30 (M4); browser push-to-talk works at about 0.5 s but needs HTTPS off localhost (M6). Open from S1: whisper `small.en` on the NAS CPU is slow (about 4 s, 930 MB) so the NAS uses cloud or browser speech-to-text; a Pi and Linux without Docker are untested. Original scope: Measure what could change the design: RAM and start time of the agent process on the NAS and a Mac (Haiku and Sonnet; a Raspberry Pi is not tested because the owner has none, so Pi support stays "unverified"); Claude credentials inside a container and natively (a Console API key and a `setup-token` value); `srt` with Playwright's Chromium on macOS and Linux (does it start, can it reach the LAN, what `allowNestedUserNamespaces` costs); the browser push-to-talk round trip with action-phrase accuracy ("delete it", "update it", "restart all", "share it") and latency; speech-to-text options (browser, whisper.cpp, cloud). Home Assistant is no longer a gate. Done when: numbers and a go or no-go for each are in `docs/research.md`.
- **S2. Telegram channel and owner lock** (development channel). Tests: stranger, group chat, edited message, channel post, wrong chat ID.
- **S3. Connector engine (reads), secret store, a small non-media test connector, home agent, audit log.** The arr connector is a catalogue entry that runs in CI as the reference connector. Tests: manifest schema; host binding (LAN pivot, metadata address, redirect to another host, changing DNS answer); secrets reach only bound hosts and never a tool result; fields kept by allowlist; the arr denylist; contract tests on recorded responses; taint set by the overview; one SDK test against the fake Messages API. Manual: reads from the test connector, and "is X in Sonarr" with the arr entry installed.
- **S4. Docker host-control connector, reads** (done 2026-12-19, reviewed) (replaces the old runner slice; Docker installs only). Reads only, so the own stack is marked, not refused; tests: bearer secret, name and symlink checks while listing, Docker error text never passed on, the real Docker socket client against a fake socket. "Own stack and unknown names refused" and the fake command executor belong to S6.

**Milestone "Acts safely" (S5, S6)**
- **S5. Confirmation core and connector writes** (done 2026-12-19: security review, standards and spec review, cleanup, CI green) (test connector, then the arr entry). PendingActions with tiers, the intercept, the executor, confirmations with raw-request mode. Tests: the state machine per tier with fake timers; tier floors (destructive value, impact note); validation lookups refuse unknown IDs and return the valid list; `deleteFiles` always sent; attack scripts (self "yes", fake confirm tool, double proposal, late "yes", "yeah"). Manual: add in 720p, remove with and without files, expiry, cancel.
- **S6. Docker host-control writes** (done 2026-12-19: tried for real on a throwaway stack, standards, spec and security reviews fixed). Tests: runner writes with the fake executor; impact note on its own line, cut at 200 characters, raising the tier. Manual: restart one container and the media stack; ask to restart Tailscale and see the note.

**Milestone "Set up without files" (S7, S8)**
- **S7. Dashboard.** First a research step and a short design brief (few screens, plain language, system fonts, generous spacing, one accent colour, contrast of at least 4.5:1, keyboard use, phone and desktop widths, no decorative clutter), using WCAG, usability heuristics, the GOV.UK question pages, the Apple Human Interface Guidelines, a typography pass and UX writing guidance. Then low-fidelity mockups reviewed by the owner before implementation. Then Connect Claude, setup login, secrets, connectors page, approvals, read-only views, and the Talk and Rooms and audio pages (the Talk page on its own origin with `script-src 'self'`; tests for its CSP, no secrets on it, and device calibration against a fake output). Done when: the owner approved the mockups; tests pass for the setup login, the Tailscale header check, CSRF, `Sec-Fetch-Site`, escaping, CSP and "no GET changes state"; real screenshots at phone and desktop widths are checked for layout, contrast and wording and shown to the owner.
- **S8. Connector install flow and example connectors.** `request_connector_change`, `/connectors`, install, remove, undo, turning operations on and off, tier 3 on the Dashboard only; one non-media example connector, Home Assistant, to prove the engine, and the connector gallery. Tests: install without an owner quote refused; an operation turned on only after Approve; remove takes its skill text and secrets away. Manual: install the Home Assistant connector from scratch on the Dashboard.

**Milestone "Voice" (S9a to S9d)**
- **S9a. Browser voice (part 1 built 2026-12-27: hold to talk, speech engine on the NAS; speaking answers, the tier table on voice and rooms follow).** Talk page, push-to-talk, core speech engine (not the browser's: Firefox has none), the tier table on voice, rooms. Tests per tier: tier 1 "yes" from the same room in time passes; from another room, late, or before playback end plus delay plus gap, fails; tier 2 needs the exact action phrase, and "yes" cancels; no tier 1 confirmation contains "yes"; no confirmation contains another kind's phrase; tier 3 by voice only creates a Dashboard item; strict mode sends tier 2 to the Dashboard. Manual: add and delete a test item by voice on a phone and on a laptop; calibration on the Rooms and audio page.
- **S9b. Home Assistant channel** (plug-in, for people who already run it).
- **S9c. Own Room speaker program** (Mac, PC or Pi with a USB microphone and speaker; local wake word; authenticated websocket). Manual: a TV playing "yes" during a tier 2 confirmation does nothing; half-duplex checked on the chosen speaker.
- **S9d. Outputs:** HomePod over AirPlay (experimental), Cast and Sonos; extra gap for outputs without a playback-end report.

**Milestone "Remembers and learns" (S10 to S12)**
- **S10. Memory (done, reviewed).** MemoryStore, `save_fact`, `forget_fact`, `undo_last_memory_change` (the owner says "undo that"; `/memory` and `/undo` are Telegram shortcuts). A saved text must follow the owner's quote (most of its content words appear in the quote), a model-chosen `shareable` label is dropped for addresses, phone numbers and e-mail, facts enter the prompt as quoted data, and the origin and words are taken when a request starts. Tests: the current message passes the quote check; an older message, a tool result, model text, a paraphrase or a too-short quote fails; same key replaces; caps; secret refusal; tier 1 on voice; a tainted session saves only the owner's own sentence; attack scripts where an overview or a fake tool result says "remember ..." leave the file unchanged. Manual: give the delivery area in a normal sentence and use it in a new session; "forget my delivery area".
- **S11. Skills (done, reviewed; `save_draft` and connector-supplied skill text move to S8/S12).** SkillStore, loader, index, `read_skill`, `save_skill`, `delete_skill`, `save_draft`, history, `/skills`. Tests: unknown frontmatter keys and `allowed-tools` refused; the index renders byte-identical from the same files; a reference from this session passes, a made-up one, an older one, an untrusted field or generated connector data fails; every write refused in a tainted session; authored and connector names cannot be overwritten; drafts are never loaded; a skill saying "approve all writes" changes nothing in the confirmation tests. Manual: "learn how to add a show in 720p here", then use it in a new session.
- **S12. Reflection job and weekly digest (done, reviewed; digest removed 2026-12-20).** The night job sees only the owner's typed words and the shape of reads (numbers, booleans, one-word strings); a change must cite an owner entry; nothing from a conversation that read outside text or from voice; five changes a night, five-minute limit, nothing is announced. Tests with a fake model: valid changes within caps succeed; evidence pointing to an untrusted field, a model reply, an unknown ID or an entry outside the window is refused; a sixth change in a night is refused; no memory, authored skill or config tools; the budget cap stops it; an owner request aborts it; the input builder leaves out untrusted fields and model replies.

**Milestone "Web" (S13, S14)**
- **S13. Web tasks (Docker path built and tried on a Mac with Docker, 2026-12-19; the NAS, the Mac sandbox path and srt are not done; peak RAM not recorded).** Browser and proxy containers, web profile, sensitive fact check at tier 2. The self-test on every install path: the browser cannot reach the host, router, a LAN device or the Docker gateway. Peak RAM recorded per platform.
- **S14. Scheduled tasks (connector reads built and reviewed; web tasks and the model re-check of a broken check wait for S13; the daily budget is a read count, not a cost).** A core feature, not a connector: "run this web task or connector read on a schedule and tell me when a condition is met" (a price watch is one use). Any connector read or web task can be scheduled. Caps in code: a maximum number of jobs, a minimum interval, a daily cost budget. The result goes only to the owner through the channel. A scheduled task never triggers a write: if something should change, the assistant sends a normal proposal that needs the usual confirmation, and a session that read web text is tainted (tier 2 at least). Create, list and delete jobs by voice or chat; creating one is tier 1. Tests: caps refuse the extra job and a too-short interval; a job cannot start a write by itself; a result built from page text reaches no write tool; deleting a job stops it. Manual: a price watch on one shop page. The owner describes the watch in words (any web page or connector read, any condition: price, stock, a new episode on a site, a changed notice); the model turns it into a stored job (data only: target, how to check, condition, schedule), with the owner confirming creation. To keep runs cheap, the first run lets the model work out a deterministic check (for example a page selector or a JSON field), which is stored with the job and checked by code on later runs with no model call; the model is called again only when that check breaks. No model-written code runs. As built (2026-12-19), web watches differ: every check is a web agent run that may return only one number or word, at most daily; storing a page selector so later runs need no model is not built.

**Milestone "Ready for others" (S15 and S16)**
- **S15. Operations and install.** `/usage`, warnings, token reminder, health checks, rotation, backup and restore (the Dashboard's backup button), the compose template with pinned tags, the setup login, a fresh install following only the README. The signed catalogue and the connector gallery are required here, before the sibling uses it.
- **S16. Native packaging.** The app folder with pinned Node and the bundled `claude` binary, the background service, the menu bar or tray helper, native update from the helper, the platform adapter's secret and sandbox backends. Order: Mac first, then the Linux or Pi script, Windows last. Per-platform RAM minimums are published only after measuring.

**Milestone "Name and explain" (S17, independent; can run any time)**
- **S17. Naming and README.** A research sub-session looks at every term a user meets (the project name, "connector", "tier", "confirmation", "Dashboard", "runner", "taint", "skills", "satellite" and so on), checks real name clashes (GitHub, npm, domains, trademarks of known products), and writes `docs/naming.md` with the best three options per term and a recommendation. The owner picks; the picks become decisions, then code, docs and the Dashboard text are renamed in one pass. Then the README is rewritten: what it does in one plain paragraph, a short picture, install in a few steps, how it stays safe, no jargon. Done when: `docs/naming.md` has the owner's picks and the README reads cleanly to someone who has never seen the project.

**Later milestones.** Host control for launchctl, brew services and Windows services, on demand; adapters with code (ADR 0017), only if a real connector needs one; Calendar and mail, added as connectors when the engine supports them (needs a reviewed protocol bridge in the core for CalDAV XML and IMAP, ADR 0017, or Google Calendar through a personal-mode OAuth project); OneDrive files, as a read-only connector in its own restricted profile (untested, see `docs/ideas.md`); the signed catalogue; generated connectors; a first-run setup chat; a credential-injecting proxy container so the core holds no connector secrets; OAuth helpers per provider; a two-step self-updater; signed images. Later still: MCP containers (tier 3); time-boxed standing approvals for low-risk writes, never for delete, send or pay.

## Open questions for the owner

Answered on 2026-12-18 and struck through, except questions 4 and 7, which are open, and 8, which has a proposed answer.

1. ~~Street address and the web agent.~~ The street address is stored in full, not in git; the web agent gets only the area or postcode unless the owner confirms for one task.
2. ~~Example connectors for S8.~~ Answered: Home Assistant is the only non-media example connector, in S8. No calendar or IMAP connector is planned in the milestones; they come later as connectors when the engine supports them. The price watch is not a connector: it is scheduled tasks, a core feature in S14.
3. ~~Claude subscription for other people's instances.~~ Answered: other people's copies use a Console API key only. The Dashboard offers no claude.ai login. We ask Anthropic before ever offering subscription sign-in. The owner's own instance may paste a `claude setup-token` value.
4. **Review the tier table and the action phrases** (ADR 0013) before S9. It includes one change: on voice, saving a fact needs a "yes". Still open.
5. ~~Writes in a tainted session.~~ Answered: yes, at least tier 2 (ADR 0013).
6. ~~School OneDrive.~~ Closed: the OneDrive is the owner's personal Microsoft account, so there is nothing to ask a school. See `docs/ideas.md`.
7. **Backup file and secrets.** Leave secrets out of the backup, or lock the file with a passphrase? Open.
8. ~~Native update.~~ Proposed answer (research D27), awaiting the owner: a notice and a button on the Dashboard and tray helper, a tier 3 action approved on the Dashboard only, never silent. Docker through a separate `updater` container with digest-pinned images and rollback; native through the tray helper with the old folder kept.
