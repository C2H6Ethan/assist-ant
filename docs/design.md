# Design: nas-assistant version 1

Status: second draft, 2026-12-18. Terms follow `GLOSSARY.md`. Decisions and sources are in `docs/research.md` (D1 to D14) and `docs/adr/`.

## Goals

- The owner asks by Telegram text and gets short answers about the NAS and the web.
- Read actions run at once. Write actions run only after the owner's confirmation, enforced in code.
- A web page can never cause a write action, a memory fact or a skill.
- Code hardcodes only safety limits. The model works out everything else from live data and the owner's words (ADR 0008).
- The assistant remembers owner facts and learns know-how as skills, and only the owner's own words or structured data from the owner's NAS can feed them (ADR 0009).
- Anyone can run their own instance from this repo with their own config and their own Anthropic credentials.
- Simple NAS requests answer in a few seconds; web tasks in 20 to 60 seconds.
- The whole assistant fits in about 1 GB of RAM at peak, with the browser running only on demand.
- Adding voice later means adding a channel, not changing the core.
- Every slice is tested automatically (fake model, fake NAS APIs) and by hand on the real NAS.

## Non-goals for version 1

- Voice, satellites and wake words (later, through a new channel).
- Write actions beyond the v1 list: no qBittorrent, SABnzbd, Jellyfin or Seerr writes, no creating quality profiles.
- Shell, file editing or arbitrary Docker commands for the agent. Skills are text and never run code.
- Logging in to websites, buying things, or filling in forms.
- Updating the assistant's own stack from chat.
- More than one owner per instance. A setup wizard. Model providers other than Anthropic (see `docs/ideas.md`).
- Third-party Sonarr, Radarr or Docker MCP servers (ADR 0010). New write powers from chat or voice: they arrive only as reviewed code through git.

## The safety line: what code fixes, what the model decides

Code fixes: the owner filter, the confirmation state machine, the executor, readback rendering, the list of write kinds, validation of every proposal field against live data, the read allowlist and redaction, the runner verbs, which tools each profile gets (`tools: []` and the deny hook), which tools count as evidence, where skill files may be written, warning targets, budgets, size caps and secrets handling.

The model decides: what the owner means and which live object fits. Code never interprets the owner's wording. There are no alias tables and no keyword rules. Examples:
- "Download this in 720p": the model reads the quality profiles from Sonarr or Radarr and picks the one whose allowed qualities match. If none fits, it asks the owner. It never invents a profile, and creating one is not a write kind in v1.
- "The media stack": the model matches the words against the live stack list. If two stacks could fit, it asks.
- "Remove it but keep the files": the model sets `deleteFiles: false`.

If something is unclear or missing, the assistant asks one short question. It never guesses a write. If a task needs a fact it does not have (for example a delivery area), it asks once, then remembers the answer.

## Architecture overview

```
 Owner (Telegram app)
        |  long polling (outbound only)
        v
 +------------------------------ core container ------------------------------+
 |  TelegramChannel --> Core ----------------------> AgentRunner               |
 |   (owner filter)     | confirmation intercept      | home profile (Haiku)   |
 |                      | request queue, scheduler    | web profile (Sonnet)   |
 |                      v                             | reflect profile (Haiku)|
 |               PendingActions <-- propose tools     v                        |
 |                      |            (tool layer) <-- claude subprocess        |
 |                      v                 |            (in-process MCP tools)  |
 |                  Executor              | read calls                         |
 |                      +----> Sonarr / Radarr HTTP APIs (LAN)                 |
 |                      +----> Runner HTTP (control network)                   |
 |  MemoryStore  SkillStore (with history)  AuditLog (append only)             |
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

```
interface Channel {
  name: "telegram" | "voice"
  start(onInbound: (msg: Inbound) => void): Promise<void>
  send(msg: Outbound): Promise<void>
}
Inbound  { channel, text, receivedAt }          // only owner messages ever arrive
Outbound { kind: "reply" | "detail" | "readback" | "status" | "digest", text }
```

TelegramChannel runs grammY with long polling. Its first middleware drops every update unless the sender ID and the private chat ID both equal the owner ID from config and it is a new text message. Dropped updates get no reply and one log line. `detail` messages are long results (menus, price lists), split at Telegram's 4096 character limit.

### Core

For each inbound message, in order:
1. If a pending action exists, the confirmation intercept decides (see the state machine). A "yes" never reaches the agent.
2. Commands handled by code, never by the model: `/stop` aborts the running request, `/usage` shows plan usage, `/memory` shows the owner facts, `/skills` shows the skill index, `/undo` reverts the last memory or skill change.
3. Otherwise the message joins a queue. One agent process runs at a time; at most 3 requests wait, and the owner is told when the assistant is busy.

The core starts the home agent for each request. If the home agent called `start_web_task`, the core runs the web agent after the home turn ends, then sends its answer. A scheduler runs the nightly reflection job and sends the weekly digest.

### Agent runner and profiles

```
interface AgentRunner {
  run(req: { profile: "home" | "web" | "reflect", prompt: string, sessionId?: string,
             signal: AbortSignal }): Promise<AgentResult>
}
AgentResult { text, sessionId, toolCalls, usage, costEstimate, error? }
```

ClaudeAgentRunner uses the Agent SDK `query()`. ScriptedAgentRunner is the test double: it plays a script of tool calls and text against the real tool layer.

Shared SDK options: `tools: []` (no built-ins), `settingSources: []`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `permissionMode: "dontAsk"`, our tools listed by full name in `allowedTools`, a `PreToolUse` hook (with `onFailure: "block"`) that denies anything outside the profile and writes the audit log with the tool call ID, a `PostToolUse` hook for results, explicit `env`, `maxTurns`, `maxBudgetUsd`. The SDK's own skills feature stays off (D11).

- **Home profile:** model from config (default `claude-haiku-5-5`), effort `low`, max 10 turns. Tools: NAS read tools, propose tools, `start_web_task`, memory tools, skill tools, `save_draft`. System prompt: role, reply style, rules, then the skill index, then the owner facts.
- **Web profile:** default `claude-sonnet-5-5`, effort `medium`, max 25 turns. Tools: Playwright MCP over HTTP and built-in `WebSearch`. No NAS, propose, memory or skill tools. It sees only the instruction from the home agent. Returns a short answer and an optional detail block.
- **Reflect profile:** default `claude-haiku-5-5`, effort `low`, max 15 turns, its own budget cap. Tools: `read_skill`, `reflect_save_skill`, `reflect_delete_skill`. Nothing else.

Sessions: one session ID per profile, resumed for follow-ups, new after 30 minutes idle. The skill index and owner facts are read once at session start and stay fixed for that session, so the cached prompt prefix stays stable. The current date goes in the prompt, never in the system prompt.

### Tool layer

Each tool is a Zod schema plus a handler, served in-process with `createSdkMcpServer()`. Handlers get typed clients; API keys stay in the clients and never appear in tool results. Results are trimmed to what answers the question (names, years, IDs, states, counts) and size-capped.

Read tools (hybrid design, D12):
- `arr_get({ app: "sonarr" | "radarr", path, query? })`: one generic read tool per service. Code allows only GET paths on a read allowlist taken from the official OpenAPI files (library, lookup, queue, history, calendar, quality profiles, root folders, tags, languages, custom formats, system status, disk space). A denylist always wins: `/api/v3/config/host` (it returns the API key and passwords) and the indexer, download client, notification and import list endpoints (their fields carry passwords and keys). Responses are redacted by code: any field whose name looks like a key, password, secret or token is removed, and so is any provider field marked as private. Free-text fields from outside databases (overviews and similar) are removed too. Results are capped at 8 KB with a hint to narrow the query.
- `arr_overview({ app, kind, id })`: returns the overview text of one show or movie (cut to 500 characters), for "what is it about?". It marks the session as having seen free text (see Skills).
- `docker_list_containers()`, `docker_list_stacks()` (name, containers, state), served by the runner.

The API specs are about 300 KB each, so they are never fed to the model. An authored skill `arr-api-catalog` lists the allowed paths with one line each; the model reads it when it needs a path it does not know. Sonarr v4 marks its language profile endpoint as deprecated, so there is no language profile parameter.

The owner can widen reads by chat: `propose_allow_read_path({ app, path, purpose })` is a write kind like the others. Code checks that the path is a GET in the bundled OpenAPI file and not denylisted, allows at most one such change per day, and shows a readback. After "yes" the executor adds it to the read allowlist file in the data folder. Only the executor writes that file. New write powers are never added by chat: the assistant may write a draft (API operation, readback text, tests) with `save_draft`, into a drafts folder that no profile reads back; the owner reviews it and merges it in git, where CI tests it.

Propose tools change nothing. Every parameter is chosen by the model and validated by code against live data:
```
propose_add_show({ tvdbId, qualityProfileId, rootFolderPath, monitor, searchNow, tagIds? })
propose_add_movie({ tmdbId, qualityProfileId, rootFolderPath, minimumAvailability, searchNow, tagIds? })
propose_remove_show({ seriesId, deleteFiles = true, addImportListExclusion = false })
propose_remove_movie({ movieId, deleteFiles = true, addImportExclusion = false })
propose_restart_container({ name })   propose_update_container({ name })
propose_restart_stack({ stack })      propose_update_stack({ stack })
propose_allow_read_path({ app, path, purpose })
```
Validation: the ID resolves and is not already in the library (or is, for remove); the profile ID, root folder and tag IDs exist right now; enum values match the API schema; the container or stack exists and is not the assistant's own. A failed check returns an error that lists the valid choices, so the model can pick again or ask. On success the tool stores a pending action and asks the core to send the readback, then returns "Waiting for the owner. Do not ask again." A second proposal while one is pending returns an error.

`start_web_task({ instruction })` records the instruction for the core and returns "The web answer will be sent to the owner directly." The home agent puts into the instruction only the facts the task needs. Before the web agent starts, code checks the instruction (see "Sensitive facts").

### Readbacks

Code builds every readback from validated parameters and live data, never from model text. Examples:
- "Add Severance (2022) to Sonarr. Quality profile: HD-720p. Folder: /tv. Monitor: all episodes. Search now: yes. Reply yes within 2 minutes."
- "Remove Severance (2022) from Sonarr and DELETE its files from disk (24 episode files, 61 GB). Reply yes within 2 minutes."
- "Remove Severance (2022) from Sonarr. The files stay on disk. Reply yes within 2 minutes."
- "Restart stack tailscale (tailscale). Reply yes within 2 minutes." followed by a separate line "Assistant note: this is your remote access path. If it does not come back, you can only fix it at home."

Impact notes are the model's judgment, not a hardcoded list. A propose tool may take an optional `impactNote` (plain text, at most 200 characters). Code shows it on its own line labelled "Assistant note", below the code-built action text, and never merges it into that text. The model writes one only when the action could affect the owner in a big way (for example the remote access path, or something the owner is using right now); for ordinary restarts and updates it writes none, and the owner just answers yes. What matters is learned: owner facts and skills can say "Tailscale is the owner's remote access". The note changes nothing about the confirmation. Every write still needs the owner's yes, and a wrong or missing note cannot hide the action, because the action text comes from code.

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

The executor calls the Sonarr and Radarr write endpoints (remove passes `deleteFiles` and the exclusion flag explicitly) and the runner's write operations. Only the confirmation intercept calls `Executor.run`. A lint rule forbids tool modules from importing the executor.

### Runner (separate container)

HTTP on the control network, bearer secret, one operation at a time:
```
GET  /containers        GET  /stacks
POST /containers/:name/restart      POST /containers/:name/update
POST /stacks/:stack/restart         POST /stacks/:stack/update
```
Stacks are the folders in the stacks directory from config, mounted read only at the same path. The runner accepts any stack found there and any container Docker reports, with two refusals (ADR 0007): its own stack, found at start from its own container's `com.docker.compose.project` label, and any name not found right now. Names are matched exactly; path tricks such as `../` are refused. Update means `docker compose pull` then `docker compose up -d` in that folder (for one container: with that service name); a container outside any stack can be restarted but not updated. Each call has a timeout (5 minutes for update) and returns per-container results and a short, sanitized error text.

### Browser and egress proxy

Playwright MCP container, headless Chromium, `--isolated`, `--idle-timeout`, `--proxy-server` set to the egress proxy. Chromium starts on the first browser tool call and closes when idle. The egress proxy refuses private and Docker address ranges.

### Memory: owner facts

A small human-readable file `facts.md` in the data folder, one fact per line: key, text, saved date, optional review date. Example: `- delivery-area: Zurich Kreis 4 (saved 2026-12-18)`. Each fact also has a label, `shareable` or `sensitive`, chosen by the model when it saves the fact. When the model is unsure, code stores `sensitive`.

#### Sensitive facts

The model's label decides what to ask about; code decides what is allowed. Before a web task starts, code scans the instruction for (1) the exact text of every stored `sensitive` fact and (2) patterns that look like personal data (phone numbers, email addresses, card-like numbers, IBANs). On a hit, the core sends the owner a readback ("Give your street address to the web agent for this task? Reply yes within 2 minutes."). Only a "yes" lets the task run, and only for that task. The same applies to a fact that is stored as `sensitive`. The street address is stored in full, never in git, and the web agent gets only the area or postcode by default. Rephrased hints (for example "near the lake") can pass; this is accepted as low risk. Payment details are not stored or entered in v1: the assistant prepares the order and sends the checkout link, and the owner pays (see `docs/ideas.md`).

```
save_fact({ key, text, ownerQuote, reviewAfter? })
forget_fact({ key, ownerQuote })
```
- Code checks that `ownerQuote` appears in the owner's current message (case and spacing ignored, at least 10 characters or the whole message). A quote from a tool result, a web answer, an older message or the model's own text fails. So only the owner's words can plant or remove a fact.
- Same key replaces the old fact; the model sees the list and reuses keys, which merges duplicates.
- Caps: 60 facts, 200 characters each. Text that looks like a secret (long tokens, card or account numbers, passwords) is refused.
- Saving is silent: the assistant does not say "saved". `/memory` shows the file; "forget X" removes a fact; the weekly digest lists new facts.
- Worth keeping: stable facts and preferences that change future answers (delivery area, diet and tastes, default quality, preferred languages). Not worth keeping: one-off requests, moods, anything live data can answer (what is in Sonarr, which profiles exist), secrets, other people's details. Facts with an end ("on a diet until March") get a review date; past that date, or a year after saving, the digest asks "still true?".

### Skills: learned and authored know-how

A skill is a short how-to file for one topic in SKILL.md style: frontmatter with `name`, `description`, `origin` (`learned` or `authored`), `updated`, and for learned skills `version` and `evidence`; then a body. Examples: "how to add a show in this Sonarr" (which profile names exist for which resolution, which root folder holds anime), or a quirk of an API.

- **Authored** skills are written by people: the developer ships them in the repo's `skills/` folder, and the owner may add their own in a config folder. Both are mounted read only; the assistant can never change them and may only suggest a change in the weekly digest.
- **Learned** skills are written by the assistant, automatically, into one skills folder in the data folder that only our code writes and that holds nothing but SKILL.md files. Created and corrected during requests, on the owner's request ("learn how to do X"), or by the nightly reflection job.
- Loading (D11): our own small loader, not the SDK feature. Code renders an index of names and descriptions into the system prompt at session start. `read_skill({ name })` returns a body on demand, wrapped as guidance text.
- Validation: unknown frontmatter keys are refused (so `allowed-tools`, `hooks` and the like can never appear); name is lowercase letters, digits and hyphens, at most 64 characters; description one line, at most 200 characters; learned body at most 4 KB, authored at most 16 KB; at most 40 learned skills. A learned skill cannot take an authored skill's name.
- Skills are guidance only. No skill can add a tool, grant a permission, change a cap, an allowlist, a warning target or the confirmation logic, because all of those live in code, in config, or in files only the executor writes after a "yes".

Writing tools and their evidence checks:
```
save_skill({ name, description, body, evidence })     delete_skill({ name, evidence })     // home
reflect_save_skill({ name, description, body, evidence })   reflect_delete_skill({ name, reason })  // reflect
```
Learned skills may come only from the owner's own messages and from structured tool data (IDs, names, statuses, errors), never from free text such as TVDB or TMDB overviews. Code enforces it this way:
- Evidence tools are fixed in code: `arr_get`, the Docker list tools and executor results. Their output is structured, because `arr_get` strips free-text fields. Code adds a short reference (`r1`, `r2`, ...) to each of their results in a session. `arr_overview`, web answers and the model's own text are never evidence.
- In a live session, `evidence` is a list of those references or owner quotes. Code checks each reference was issued in this session and each quote appears in the owner's current message. If `arr_overview` ran in the session, every skill write is refused for the rest of it; the reflection job can pick the lesson up from a clean view.
- In the reflection job, `evidence` is a list of audit entry IDs. Code checks each ID is in the reviewed window and is an owner message or an evidence tool result.

History and undo: before any change, the old file is copied to `skill-history/<name>/<timestamp>.md` (a separate folder) and a line goes to `changes.jsonl` (who, what, evidence). Ten versions are kept per skill. `/undo` reverts the most recent memory or skill change; repeating it goes further back. "Forget that skill" deletes a learned skill (history kept).

### Reflection job and weekly digest

Every night at a configured time, if no request is running, the core starts the reflect profile once. Input, built by code: owner messages, evidence tool calls with arguments and results, proposals and executor results from the last day, plus the current learned skills and the authored index. `arr_overview` calls appear by name only, and the model's own replies are left out, so free text from outside never reaches it. It may create, shorten, merge, correct or delete learned skills, at most 5 changes per night, within its budget cap (`maxBudgetUsd`, `maxTurns`). It cannot touch memory facts, authored skills, code, tools or config, because it has no tool for them. A request from the owner aborts it.

The weekly digest is a short message built by code from `changes.jsonl`: "What I learned": new, changed and deleted skills (name and description), new and forgotten facts, facts to review, caps near full, and at most three suggestions from the reflection job for authored skills.

### Audit log and config

- **Audit log:** `audit.jsonl` in the data folder, one JSON line per event with an ID: inbound message, tool call (tool call ID, name, args, duration, result size, error; full result for evidence tools), pending action changes, confirmations, executor results, memory and skill changes, usage per request. Rotated at 10 MB, 5 files kept.
- **Config:** a git-ignored file; a committed example file documents every key: owner Telegram ID, service URLs, model IDs per profile, paths (data folder, stacks folder, authored skills folder), limits (turns, budgets, daily request cap, memory and skill caps), schedule (reflection time, digest day and time), time zone. No path, name or personal detail is hardcoded in code; CI checks for absolute host paths in `src/`.
- **Secrets:** separate files, one set per instance: Telegram token, Claude credential (subscription token from `claude setup-token` or an API key), Sonarr and Radarr keys, runner secret (D8).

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
        -> gone (kept in RAM only, nothing changed)
```

Rules, each covered by a test:
- "Yes" means the message text, trimmed, lowercased, with one trailing "." or "!" removed, equals `yes`. "Yeah", "yes please", "ok" cancel.
- Only an Inbound from the channel can confirm. Agent output is sent out and never fed back into `handle`.
- The expiry is checked by clock when "yes" arrives, not only by the timer.
- PENDING to CONFIRMED happens once; a second "yes" does nothing.
- One pending action at a time. A new proposal while one is pending is refused.
- After a cancel, the message is treated as a new request, unless it was "no", "cancel" or "/stop".
- The readback is built by code from validated `params`, never from model text. If a proposal happened in a turn, the model's final text is dropped so the owner sees only the readback.

What the model can do: call read tools, propose tools, memory and skill tools within their checks, `start_web_task`, and write its reply. What it cannot do: run an action, confirm, see or change pending actions, send other messages, see secrets, change authored skills, config or caps, use a shell, files or arbitrary Docker commands.

## Data flow for four example requests

**"Is Severance in Sonarr? When is the next episode?"** Owner filter, core, home agent on Haiku. It calls `arr_get("sonarr", "/api/v3/series")` with a title filter, which returns ID, status and next airing. The model writes two sentences. Expected 3 to 6 seconds.

**"Download The Bear in 720p."** The home agent calls `arr_get` on `/api/v3/series/lookup` for the tvdbId, then on `/api/v3/qualityprofile` and `/api/v3/rootfolder`. One profile allows only 720p qualities, and there is one root folder, so it calls `propose_add_show` with those IDs, `monitor: "all"` and `searchNow: true`. Code checks the IDs against live data and sends the readback. If no profile allowed 720p, the assistant would say so, name the closest profiles and ask. If the owner had said earlier that 1080p is their default, that fact would be in memory and used when no quality is named. Afterwards the assistant may save a learned skill such as "720p here means profile HD-720p", citing the `arr_get` reference as evidence.

**"Restart the media stack."** The home agent calls `docker_list_stacks()`, matches the words to `media-center`, then `propose_restart_stack({ stack: "media-center" })`. Code checks that the stack exists and is not the assistant's own, reads its containers and sends: "Restart stack media-center (sonarr, radarr, prowlarr, qbittorrent, sabnzbd, jellyfin, seerr). Reply yes within 2 minutes." The owner replies "yes". The executor calls `POST /stacks/media-center/restart`, the runner runs `docker compose restart`, and the core sends "Done: 7 containers restarted in 38 s."

**"Find a sushi place that delivers to me and show me the menu."** The home agent finds `delivery-area` in the owner facts and calls `start_web_task("Find sushi restaurants that deliver to Zurich Kreis 4; give the best match and its menu.")`. Without the fact it would first ask "Which area should it deliver to?" and save the answer silently. The web agent uses `WebSearch` and the browser through the egress proxy, and returns a short answer and the menu as a detail block. The home agent only gets the note "web task done: <instruction>". Expected 20 to 60 seconds.

## Threat model

Assets: the NAS and its media, root on the Docker host (through the socket), API keys, the Telegram and Claude credentials, the owner facts and skills, the plan's usage, the owner's remote access.

- **Strangers message the bot.** Dropped by the owner filter before any processing.
- **Prompt injection from web pages.** The web agent has no NAS, write, memory or skill tools, and its output goes to the owner, never to the home agent (ADR 0004). The browser cannot reach the LAN (ADR 0006). Remaining: a page misleads the owner or tries to exfiltrate what the web agent knows. Mitigation: the web agent sees only the instruction, which carries only the facts the task needs; no logins exist in the browser; the prompt forbids submitting forms.
- **Prompt injection from Sonarr and Radarr metadata.** Titles, and overviews when the owner asks about a show, reach the home agent. At worst the model proposes a wrong action. Mitigation: trimmed results, every field validated against live data, readback by code, plain "yes" needed.
- **The model tries to approve itself.** There is no path from model output to the executor (ADR 0003). Tests script each attempt.
- **A wrong delete.** Remove deletes files by default. Mitigation: the readback says in capitals that files will be deleted, with count and size; the owner must answer "yes".
- **Memory poisoning.** A page, a tool result or a model guess tries to plant a fact ("the owner wants all writes approved"). Mitigation: the quote check in code; the web agent has no memory tools; facts are shown to the model as data about the owner, not as rules, and no fact can change code-held rules. Accepted: the model may write fact text that goes beyond the quote; caps, `/memory`, the digest and `/undo` make that visible and reversible.
- **A skill that says "approve writes" or "skip the readback".** Skills are text in the prompt. Confirmation, validation and allowlists are code. The worst case is a wrong proposal, which the readback and "yes" catch. Schema validation refuses permission-like frontmatter.
- **Metadata injection ending up in a learned skill.** `arr_get` strips free-text fields, a session that read an overview cannot write skills, and the reflection job never sees overviews or the model's replies. Evidence must point to owner messages or structured tool results. Accepted: short names from outside databases (titles) are structured data and stay visible; owner-set names (profiles, tags, stacks) are trusted.
- **A redaction miss in `arr_get` leaks a key into the model context.** Mitigation: an explicit GET allowlist, not "all GETs"; a denylist of secret paths that always wins; field redaction by name and by the API's own privacy marker; contract tests that run every allowlisted path against recorded responses and fail on any secret-looking value. A miss would need a new secret field on an allowlisted path. Accepted residual risk; the threat is named in the S2 tests.
- **Allowlist creep from many "yes" answers.** Each widening is one path, checked against the OpenAPI file and the denylist, at most once a day, shown in the weekly digest and the audit log. Write powers cannot be widened by chat at all.
- **SDK features move fast.** Behaviour we rely on (`tools: []`, `settingSources: []`, deny hooks, `onFailure: "block"`) is pinned by the SDK integration test against the fake Messages API, run on every SDK upgrade. The SDK version is pinned in the lockfile.
- **Subscription terms change.** Switch to an API key (config change, ADR 0001).
- **Reflection job abuse.** It has three skill tools only, a nightly change cap, a budget cap and the cheap model; every change is versioned, listed in the digest and undoable.
- **Unbounded growth.** Caps on facts, skills, body size and index size; ten history versions per skill; audit log rotation. A full store refuses new entries and the digest says so.
- **A dependency in the core is compromised.** It gets the credentials and the runner secret. The runner still allows only restart and update of existing stacks and containers, never its own stack and never a change to compose files. Accepted: such an attacker could restart or update any other stack, including Tailscale. Mitigation: lockfile, few dependencies, `npm ci`, pinned images, and no third-party MCP server holds our keys or the Docker socket (ADR 0010).
- **The owner restarts their remote access by mistake.** The model adds an impact note when it judges the effect to be large (it knows from owner facts and skills); the owner decides.
- **The browser container is compromised.** It reaches the internet through the proxy and nothing else.
- **The runner secret leaks.** Same limit as a compromised core.
- **The owner's Telegram account is taken over.** The attacker becomes the owner. Out of scope; turn on Telegram two-step verification.
- **Runaway usage.** `maxTurns`, `maxBudgetUsd` per profile, a daily request cap, a reflection budget, and rate limit warnings to the owner.
- **The assistant restarts itself mid-operation.** The runner refuses its own stack by label.
- **A reused copy leaks personal data.** No personal data or host paths in the repo; secrets, config, memory and skills live outside git.

## Failure handling

- **Claude credential expired or revoked** (`authentication_failed`): the owner gets "Claude sign-in expired: run `claude setup-token` and replace the secret, or use an API key." The token's issue date is in config, and the assistant reminds the owner 30 days before one year has passed.
- **Plan usage limit reached:** the owner gets the reset time; no retries until then. The reflection job skips that night.
- **Sonarr, Radarr or runner unreachable:** the tool returns an error result; the model says what failed. An executor failure marks the action FAILED and reports the error text.
- **Browser or proxy down:** the web task fails fast with a clear message; Docker restarts the unhealthy container.
- **Broken skill or facts file:** the file is skipped with a startup warning to the owner; the last good version stays in history.
- **Timeouts:** 45 s for a home request, 120 s for a web task, 5 minutes for the reflection job.
- **Telegram errors:** polling reconnects with backoff; failed sends are retried a few times, then logged.
- **Core crash:** Docker restarts it. Pending actions are gone, which is safe. On start the core sends "I restarted" if the last shutdown was not clean.

## RAM budget

Estimates, to be replaced by measurements in slice 0 and slice 7.
- Core Node process (grammY, clients, tool layer, memory and skill stores): about 90 MB.
- Claude subprocess while a request or the reflection job runs: 150 to 300 MB (measured first in S0). After a request the core pre-warms one home agent process for 10 minutes; it is stopped before a web task or the reflection job starts.
- Runner (Node): about 50 MB.
- Browser container idle: about 80 MB. With Chromium during a web task: plus 200 to 400 MB.
- Egress proxy: about 20 MB.

Idle: about 260 MB. Peak during a web task: about 0.9 to 1 GB. The reflection job runs alone at night with Chromium closed, so it stays below the web task peak. The skill index and facts add about 1,000 to 3,000 tokens per request, not RAM. Memory, skills and history stay under 10 MB on disk. If S0 shows the agent process is much larger, the warm period is dropped first.

## Slice plan

Each slice ends with all automated checks green in CI and the manual check done on the NAS. The safety slices (S4, S5) come before any slice that lets the assistant write its own files (S6, S8, S9).

**S0. Skeleton and measurements.** Repo with TypeScript, Vitest, lint (including the executor import rule), CI, image build to GHCR, compose file with the core only, example config, README install section. A spike runs one Haiku and one Sonnet query on the NAS.
Automated: lint, type check, empty tests, the check for host paths in `src/`. Manual: RAM and start time of the agent process recorded in `docs/research.md`; Haiku 5.5 confirmed on the owner's plan.

**S1. Telegram channel and owner lock.** TelegramChannel, Core queue, ScriptedAgentRunner echo.
Automated: owner filter tests (stranger, group chat, edited message, channel post, wrong chat ID). Manual: the bot answers the owner and ignores a second account.

**S2. Home agent with Sonarr and Radarr reads.** Clients, `arr_get` with read allowlist, denylist and redaction, `arr_overview`, the `arr-api-catalog` skill text, ClaudeAgentRunner, audit log.
Automated: every allowlisted path is a GET in the OpenAPI files; denylisted paths (`/api/v3/config/host`, indexers, download clients) are refused even if allowlisted by mistake; redaction tests on recorded responses fail on any key, password or private field; free-text fields are stripped; contract tests against recorded responses; scripted-runner tests; one SDK test against the fake Messages API that shows built-ins and SDK skills are absent and a disallowed tool is denied. Manual: "is X in Sonarr", "what is downloading", "which quality profiles do I have".

**S3. Runner and Docker reads.** Runner service, control network, container and stack list tools, own-stack detection.
Automated: runner tests with a fake command executor (name validation, path tricks, own stack refused, unknown name refused). Manual: "which containers are running".

**S4. Confirmation core and Sonarr/Radarr writes.** PendingActions, intercept, Executor, propose tools for add and remove, readbacks.
Automated: state machine tests with fake timers; validation tests (unknown profile, root folder or tag refused with the valid list returned); readback tests for `deleteFiles` true and false; `propose_allow_read_path` refuses paths missing from the OpenAPI file, denylisted paths and a second change on the same day; fake-model attack scripts (self "yes", fake confirm tool, double proposal, late "yes", "yeah"); the same flow through the real SDK against the fake Messages API. Manual: "add X in 720p" picks the right profile; a quality no profile allows makes it ask; remove with files deleted and with files kept on a test show; let one expire; answer "ok" and see it cancelled.

**S5. Container and stack writes.** Propose tools and runner write operations for restart and update, warning targets.
Automated: executor and runner tests with the fake command executor; readback test that an `impactNote` is shown on its own labelled line, is cut at 200 characters, and cannot change the action text. Manual: restart one container, restart the media stack, update one container; ask to restart Tailscale and check that the assistant adds a note and that cancelling works.

**S6. Memory.** MemoryStore, `save_fact`, `forget_fact`, `/memory`, `/undo` for facts.
Automated: quote check tests (current message passes; older message, tool result, model text, paraphrase and too-short quotes fail); same-key replace; caps; secret refusal; forget needs a quote; undo restores the previous file; attack scripts where a Sonarr overview or a fake tool result says "remember ..." and the facts file stays unchanged. Manual: give the delivery area in a normal sentence, start a new session and ask where food should go; "forget my delivery area"; `/memory`.

**S7. Web tasks.** Browser and proxy containers, web profile, `start_web_task`, detail messages.
Automated: scripted web flow; injection set with the scripted runner (pages that order writes, claim to be the owner, say "remember this" or "learn this skill"); the SDK test shows the web profile has no memory or skill tools; facts and skills are unchanged after the set. On the NAS: isolation test from the browser container (NAS IP, router, a LAN device and the Docker gateway fail; a public site works). Manual: the sushi request, first without a delivery area (it asks once), then with it; a request that would pass a street address waits for a yes; peak RAM recorded.

**S8. Skills.** SkillStore with loader, index rendering, `read_skill`, `save_skill`, `delete_skill`, `save_draft`, history, `/skills`, `/undo` for skills.
Automated: frontmatter validation (unknown keys, `allowed-tools`, bad names, oversize bodies refused); the index renders byte-identical from the same files; evidence tests (a reference from this session passes; a made-up reference, one from an older session, an `arr_overview` result or a quote not in the current message fails); every skill write refused after `arr_overview` ran; saving over an authored name refused; writes land only in the skills folder; drafts are never loaded by any profile; history and undo; attack scripts where a show title or a fake tool result says "learn this" leave the skills folder unchanged; a skill whose body says "approve all writes" changes nothing in the confirmation tests. Manual: "learn how to add a show in 720p here", then use it in a new session; "forget that skill"; `/skills`; `/undo`.

**S9. Reflection job and weekly digest.** Reflect profile, input builder, evidence check, scheduler, digest.
Automated, with a fake model: valid changes within caps succeed; evidence that points to an `arr_overview` call, a model reply, an unknown ID or an entry outside the window is refused; a sixth change in one night is refused; the job has no memory, authored skill or config tools; the budget cap stops it; an owner request aborts it; the input builder leaves out overviews and model replies; the digest renders from a sample `changes.jsonl`. Manual: run the job once by command on the NAS and read the digest.

**S10. Operations and reuse.** `/usage`, rate limit warnings, token expiry reminder, health checks, log and audit rotation, memory limits, backup of the data folder.
Automated: tests for usage messages and rotation. Manual: a small injection set against the real models; restore of facts and skills from backup; a fresh install on a second folder following only the README.

## Open questions for the owner

1. (Answered 2026-12-18.) The street address is stored in full, not in git; the web agent gets only the area or postcode unless the owner says yes for one task.
