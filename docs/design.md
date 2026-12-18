# Design: nas-assistant

Status: third draft, 2026-12-18 (owner decisions on example packs, Connect Claude, tainted writes and OneDrive applied the same day). Terms follow `GLOSSARY.md`. Decisions and sources are in `docs/research.md` (D1 to D20) and `docs/adr/` (0001 to 0013). The third draft adds integration packs (ADR 0011), the setup panel (ADR 0012), confirmation tiers for voice (ADR 0013) and one roadmap in milestones instead of a "version 1" (D20).

## Goals

- The owner talks to the assistant by voice through a speaker at home. Telegram text is the development and test channel.
- Read actions run at once. Write actions run only after a confirmation the model cannot give, enforced in code, with a tier that fits the risk (ADR 0013).
- A web page can never cause a write action, an owner fact or a skill.
- Code hardcodes only safety limits. The model works out everything else from live data and the owner's words (ADR 0008).
- Capabilities come as packs: data checked and run by a fixed core, never code written by the assistant (ADR 0011). The Sonarr and Radarr tools are pack 1, which anyone may skip. Apart from the pack engine nothing is a built-in feature except the fixed core, the Docker tools and the scheduler.
- Setup needs no file editing: the Claude account, pack keys and pack choices are set on a small web panel (ADR 0012).
- The assistant remembers owner facts and learns know-how as skills, fed only by the owner's own words or structured data (ADR 0009).
- Anyone can run their own instance with their own Claude credential, including a person without git or command-line knowledge (target, see `README.md`).
- Simple requests answer in a few seconds; web tasks in 20 to 60 seconds.
- The whole assistant fits in about 1 GB of RAM at peak, with the browser running only on demand.
- Every slice is tested automatically (fake model, fake APIs) and by hand on the real NAS.

## Not in scope for now

- Logging in to websites, buying things, filling in forms. Payment ideas are in `docs/ideas.md`.
- Shell, file editing or arbitrary Docker commands for the agent. Skills and packs never run code.
- Updating the assistant's own stack from chat.
- More than one owner per instance. Model providers other than Anthropic.
- Packs that need OAuth (calendar and mail come later as packs, see the roadmap), the signed catalogue, generated packs and MCP containers (later milestones, see the roadmap).
- ~~New write powers from chat or voice: they arrive only as reviewed code through git.~~ Superseded by ADR 0011: the owner installs packs and enables write operations on the panel.

## The safety line: what code fixes, what the model decides

Code fixes the **fixed core**, which the assistant can never change: the channel and owner filter; the confirmation state machine, the tier table and the executor with its lint boundary; the readback renderer, including the raw-request mode; the pack engine (schema checks, host binding, signature checks, untrusted fields and taint); the secret store and secret injection; the egress rules; which tools each profile gets (`tools: []`, the deny hook); provenance checks for memory and skills; budgets and caps; the audit log; the runner verbs.

The model decides what the owner means and which live object fits. Code never interprets the owner's wording: no alias tables, no keyword rules. Examples:
- "Download this in 720p": the model reads the quality profiles and picks the one whose allowed qualities match. If none fits, it asks. It never invents a profile.
- "The media stack": the model matches the words against the live stack list. If two could fit, it asks.
- "Remove it but keep the files": the model sets `deleteFiles: false`.

If something is unclear or missing, the assistant asks one short question. It never guesses a write.

## Architecture overview

```
 Owner: voice satellite --> Home Assistant Assist        Owner: Telegram (development)
                                 | conversation webhook        | long polling
                                 v                             v
 +----------------------------- core container --------------------------------+
 |  Channels (owner filter) --> Core --------------------> AgentRunner          |
 |                               | confirmation intercept   | home (Haiku)      |
 |                               | tier table, queue        | web (Sonnet)      |
 |                               v                          | reflect (Haiku)   |
 |                        PendingActions <-- tools <-------- claude subprocess  |
 |                               |           (pack_read, pack_propose, ...)    |
 |                               v                |                            |
 |                           Executor        Pack engine --> HTTP to the hosts  |
 |                               |           (host binding,   each pack names  |
 |                               |            secret store,   (Sonarr, Radarr, |
 |                               |            taint)          Home Assistant)  |
 |  MemoryStore  SkillStore  AuditLog          Panel API (one internal port)   |
 +-------|-----------------------------|--------------------------|------------+
         | control network             | browser network           | panel network
         v                             v                           v
   runner container            browser container           panel container
   Docker socket,              (Playwright MCP)            HTML forms, no JS
   compose CLI                       |                     loopback port <-- Tailscale Serve
                                     v
                             egress proxy (smokescreen) --> internet
```

The core is the only container on the normal LAN network. The runner, the browser and the panel each sit on their own internal network. The core listens on one port on the panel network. ~~The core listens on no port.~~ (Superseded by ADR 0012.) The voice channel needs one more endpoint that Home Assistant can reach, protected by a shared secret; where it listens (a shared Docker network if Home Assistant runs on the NAS, or a LAN port limited to the Home Assistant address) is decided after the S1 spike.

## Components

Signatures are pseudo-TypeScript to show shape, not final code.

### Channels

```
interface Channel {
  name: "telegram" | "voice"
  start(onInbound: (msg: Inbound) => void): Promise<void>
  send(msg: Outbound): Promise<void>
}
Inbound  { channel, text, receivedAt, satelliteId?, conversationId?, readbackEndedAt? }
Outbound { kind: "reply" | "detail" | "readback" | "status" | "digest", text }
```

- **TelegramChannel** (development and tests): grammY with long polling. Its first middleware drops every update unless the sender ID and the private chat ID equal the owner ID and it is a new text message. Dropped updates get no reply and one log line. `detail` messages are split at Telegram's 4096 character limit.
- **VoiceChannel** (the main channel): Home Assistant Assist hands each transcript to our core as its conversation agent and speaks our reply. Only Home Assistant, with a shared secret, can reach it. A satellite cannot tell who is speaking, so whoever is in the room counts as the owner; the confirmation tiers account for that. Long results are spoken as a short summary. How Home Assistant passes the satellite ID, conversation ID and playback end is checked in the S1 spike.

### Core

For each inbound message, in order:
1. If a pending action exists, the confirmation intercept decides (see Confirmation). A confirming reply never reaches the agent.
2. Commands handled by code, never by the model: `/stop`, `/usage`, `/memory`, `/skills`, `/packs`, `/undo`, `/new` (start a new conversation). On voice the same commands exist as fixed phrases.
3. Text that looks like a secret is refused with a pointer to the panel, before the model sees it.
4. Otherwise the message joins a queue. One agent process runs at a time; at most 3 requests wait.

The core starts the home agent for each request. If the home agent called `start_web_task`, the core runs the web agent after the home turn ends and sends its answer. A scheduler runs the nightly reflection job, the weekly digest and the owner's scheduled tasks (see "Scheduled tasks" in S14).

### Agent runner and profiles

```
interface AgentRunner {
  run(req: { profile: "home" | "web" | "reflect", prompt: string, sessionId?: string,
             signal: AbortSignal }): Promise<AgentResult>
}
AgentResult { text, sessionId, toolCalls, usage, costEstimate, error? }
```

ClaudeAgentRunner uses the Agent SDK `query()`; ScriptedAgentRunner is the test double. Shared options: `tools: []`, `settingSources: []`, auto memory off, `permissionMode: "dontAsk"`, our tools by full name in `allowedTools`, a `PreToolUse` deny hook with `onFailure: "block"` that also writes the audit log, a `PostToolUse` hook, explicit `env`, `maxTurns`, `maxBudgetUsd`. The SDK's skills feature stays off (D2, D11).

- **Home profile:** default `claude-haiku-5-5`, effort `low`, 10 turns. Tools: pack tools, Docker tools, `start_web_task`, memory and skill tools, `request_pack_change`, `save_draft`. System prompt: role, rules, the pack operation index, the skill index, the owner facts.
- **Web profile:** default `claude-sonnet-5-5`, effort `medium`, 25 turns. Playwright MCP and `WebSearch` only. It sees only the instruction from the home agent.
- **Reflect profile:** default `claude-haiku-5-5`, effort `low`, 15 turns, own budget. Three skill tools only.

Sessions: one per profile, resumed for follow-ups, new after 30 minutes idle or `/new`. The indexes and facts are read once at session start so the cached prompt prefix stays stable.

### Pack engine and tools

A pack is a manifest (ADR 0011): hosts, auth type, secrets bound to hosts, read operations (path template, parameter schema, fields to keep, untrusted fields), write operations (validation lookups, readback template, risk level, destructive values), optional skill text. Trust tier 0 packs ship in the image; others come later through the catalogue or as generated drafts.

```
pack_read({ pack, op, params })                    // runs a read operation
pack_propose({ pack, op, params, impactNote? })    // creates a pending action
request_pack_change({ change, pack, op?, ownerQuote })  // install, remove, enable, widen: tier 3
```

The engine, for every call:
- checks params against the schema and fills the path template; refuses an operation that is off;
- injects the pack's secrets only into requests to the hosts they are bound to; the model never sees a secret;
- egress rules: resolves the host, refuses any address that is not one of the pack's named hosts when it is on the LAN, always refuses link-local and cloud metadata addresses, connects to the checked address, follows no redirect to another host; internet calls also go through the egress proxy where possible (D15, unverified);
- keeps only the declared fields, removes any field whose name looks like a key, password, secret or token, and caps results at 8 KB;
- marks the session tainted when an untrusted field is returned; adds an evidence reference (`r1`, `r2`, ...) to structured results of tier 0 and tier 1 packs.

**The arr pack** (tier 0, pack 1, optional: an owner without the arr stack never installs it). Read operations are the allowlisted GET paths from the official OpenAPI files: library, lookup, queue, history, calendar, quality profiles, root folders, tags, languages, custom formats, system status, disk space. The denylist stays as a CI test on the manifest: `/api/v3/config/host` and the indexer, download client, notification and import list endpoints may never appear. The `overview` operation returns the overview text, cut to 500 characters, as an untrusted field. Write operations: add show, add movie, remove show, remove movie. Their lookups check that the IDs, profile, root folder and tags exist right now, and that the item is or is not in the library. Remove always sends `deleteFiles` (default true) and the exclusion flag (default false) explicitly, because the API defaults are the opposite. The facts behind this are in D12.

**Docker tools** stay built-in code: `docker_list_containers()`, `docker_list_stacks()`, `propose_restart_container({ name })`, `propose_update_container({ name })`, `propose_restart_stack({ stack })`, `propose_update_stack({ stack })`. Validation: the name exists right now and is not the assistant's own stack.

A failed check returns the valid choices, so the model can pick again or ask. On success a pending action is stored, the readback goes out, and the tool returns "Waiting for the owner. Do not ask again."

`start_web_task({ instruction })` records the instruction for the core. Code checks it for sensitive facts first (see Memory).

`request_pack_change` needs an owner quote from the current message, checked like a memory quote, so outside text cannot start an install. It creates a tier 3 pending action that the panel shows. `save_draft` writes a code suggestion into a drafts folder that no profile reads; a developer reviews it.

### Readbacks

Code builds every readback from validated parameters and live data, never from model text. Voice examples:
- Tier 1: "Add Severance, 2022, to Sonarr in HD-720p, folder tv, all episodes, search now. Shall I?"
- Tier 2: "I will delete Severance and its 24 episode files, 61 GB, from disk. Say 'delete it' to confirm."
- Tier 2 with an impact note: "I will restart the stack tailscale. Note from the assistant: this is your remote access path. Say 'restart all' to confirm."

On Telegram the same text ends with "Reply yes within 2 minutes." For packs, the readback comes from the manifest template filled by code. For generated packs it also shows the raw request built by code: method, host, path and key fields.

Impact notes are the model's judgment (optional, at most 200 characters, shown on their own labelled line, never merged into the action text). A note raises the action to at least tier 2. What matters is learned from owner facts and skills, for example "Tailscale is the owner's remote access".

### Pending actions, tiers and executor

```
PendingAction { id, kind, params, readback, tier, confirmVia, phrase?, createdAt, expiresAt, state }
interface PendingActions {
  propose(kind, params): PendingAction             // fails if one is pending
  current(): PendingAction | undefined
  confirm(id, at, via): PendingAction | Error      // pending -> confirmed, once; via must be allowed
  cancel(id, reason): void
}
interface Executor { run(action: PendingAction): Promise<ExecResult> }
```

The tier comes from the code table (ADR 0013); for pack writes it is the higher of the manifest's risk level and the code floor (destructive value, generated pack or impact note: at least tier 2). `confirmVia` lists the channels allowed to confirm: voice and Telegram for tiers 1 and 2, the panel or a Telegram button for tier 2 in strict mode, the panel only for tier 3. Only the confirmation intercept and the panel's approve call reach `confirm`, and only `confirm` leads to `Executor.run`. A lint rule forbids tool modules from importing the executor.

### Runner (separate container)

HTTP on the control network, bearer secret, one operation at a time: `GET /containers`, `GET /stacks`, `POST /containers/:name/restart|update`, `POST /stacks/:stack/restart|update`. It accepts any stack in the stacks folder and any container Docker reports, and refuses its own stack (found by its `com.docker.compose.project` label) and names it cannot find (ADR 0007). Update is `docker compose pull` then `up -d`. Timeouts: 5 minutes for update.

### Browser and egress proxy

Playwright MCP container, headless Chromium, `--isolated`, `--idle-timeout`, `--proxy-server` set to smokescreen, which refuses private and Docker address ranges (ADR 0006).

### Panel (separate container)

Mainly for setup (ADR 0012): a plain Connect Claude page (steps for `claude setup-token`, a field for the token, a separate Console API key field; no claude.ai login, D19), installing and reviewing packs with a permission summary built by code, one write-only field per pack secret (shown again only as the last 4 characters), approvals for tier 3 and strict-mode tier 2, and read-only views of facts, skills, the last 200 audit entries and usage. Plain HTML forms, no JavaScript, no keys of its own. The core accepts from it only: read views, create a proposal, approve or deny by action ID, set a secret, turn strict mode on. Reached only through Tailscale Serve on a loopback port; it checks `Tailscale-User-Login` against the owner's login; CSRF token, `Sec-Fetch-Site` and `Origin` checks, escaped text, CSP `script-src 'none'` and `frame-ancestors 'none'`. It must look clean, professional and simple (design brief and mockups first, see S7).

### Memory: owner facts

A small human-readable file `facts.md`, one fact per line: key, text, saved date, optional review date, and a label `shareable` or `sensitive` (code stores `sensitive` when the model is unsure).

```
save_fact({ key, text, ownerQuote, reviewAfter? })    forget_fact({ key, ownerQuote })
```
- Code checks that `ownerQuote` appears in the owner's current message (at least 10 characters or the whole message). A quote from a tool result, a web answer, an older message or the model's text fails.
- On Telegram saving is silent. On voice the quote proves only that the words were heard, so saving or forgetting is a tier 1 action ("Remember that your delivery area is Kreis 4. Shall I?").
- A tainted session cannot save or forget; the assistant asks the owner to say it again after `/new`.
- Caps: 60 facts, 200 characters each. Secret-like text is refused. `/memory`, "forget X", the weekly digest and `/undo` keep it visible and reversible.
- Worth keeping: stable facts that change future answers (delivery area, tastes, default quality). Not worth keeping: one-off requests, anything live data can answer, secrets, other people's details.

**Sensitive facts.** Before a web task starts, code scans the instruction for the exact text of every `sensitive` fact and for personal data patterns (phone numbers, emails, card-like numbers, IBANs). On a hit the action is tier 2 ("I will give your street address to the web agent for this task. Say 'share it' to confirm."), for that task only. The web agent gets only the area or postcode by default.

### Skills: learned and authored know-how

Short SKILL.md-style files: `name`, `description`, `origin` (`learned`, `authored` or `pack`), `updated`, and for learned skills `version` and `evidence`. Our own loader renders an index into the system prompt; `read_skill` returns a body (D11).

- **Authored** skills (developer or owner) and **pack** skill text are read only. Pack skill text comes only from tier 0 and tier 1 packs and goes away with its pack.
- **Learned** skills are written by the assistant into one folder only our code writes, during requests or by the reflection job.
- Validation: unknown frontmatter keys refused; name lowercase letters, digits and hyphens, at most 64 characters; description at most 200 characters; learned body at most 4 KB, authored 16 KB; at most 40 learned skills.
- Skills are guidance only. No skill can add a tool, grant a permission or change a cap, an allowlist, a tier or the confirmation logic.

```
save_skill({ name, description, body, evidence })     delete_skill({ name, evidence })     // home
reflect_save_skill({ name, description, body, evidence })   reflect_delete_skill({ name, reason })  // reflect
```
Evidence is a list of references issued in this session (structured results of tier 0 and tier 1 packs, Docker tools, executor results) or owner quotes from the current message. A tainted session cannot write skills. Generated pack data and untrusted fields are never evidence. History: the old file goes to `skill-history/<name>/`, a line to `changes.jsonl`; ten versions kept; `/undo` reverts.

### Reflection job and weekly digest

Nightly, if idle, the reflect profile runs once on code-built input: owner messages, evidence tool results, proposals and executor results of the day, the learned skills and the authored index. Untrusted fields appear by name only and model replies are left out. At most 5 changes a night, within its budget; an owner request aborts it. The weekly digest is built by code from `changes.jsonl`: new, changed and deleted skills, new and forgotten facts, facts to review, caps near full, pack changes.

### Audit log, config and secrets

- **Audit log:** `audit.jsonl`, one JSON line per event with an ID: inbound message, tool call, pending action change, confirmation (with channel and tier), executor result, memory, skill and pack change, panel call, usage. Rotated at 10 MB, 5 files kept.
- **Config:** a git-ignored file with a committed example: owner Telegram ID (development), owner Tailscale login, service URLs, model IDs, paths, limits, schedule, time zone, strict mode default. No host path or personal detail in code; CI checks `src/`.
- **Secrets:** pack secrets and the Claude credential live in the core's secret store, each pack secret bound to its hosts, set on the panel; until the panel exists they are read from secret files. Compose secrets stay for bootstrap values: runner secret, panel bearer secret, Telegram token (D8, D17).

## Confirmation

| Tier | What | Voice | Telegram (development) | Panel |
|---|---|---|---|---|
| 0 | reads | none | none | none |
| 1 | reversible: add, remove keeping files, restart one container, facts by voice, undo | "yes" as the next reply, same satellite, about 15 s | "yes" within 2 min | no |
| 2 | hard to undo: delete files, update, restart a stack, impact note, sensitive fact to the web agent | the action phrase ("delete it") as the next reply, about 30 s | "yes" within 2 min | strict mode only, about 10 min |
| 3 | packs, write operations, widening reads, secrets | may ask only | may ask only | Approve, about 10 min |

```
              propose (code validates, sets tier, sends readback)
   (none) ----------------------------------------------> PENDING
   allowed reply or Approve on an allowed channel, in time  -> CONFIRMED -> EXECUTING -> DONE | FAILED
   any other reply (tiers 1, 2), Deny, "cancel" or /stop    -> CANCELLED
   time passes                                              -> EXPIRED (owner told, nothing changed)
   process restarts                                         -> gone (RAM only, nothing changed)
```

Rules, each covered by a test:
- "Yes" means the text, trimmed, lowercased, one trailing "." or "!" removed, equals `yes`. The action phrase is matched the same way. "Yeah", "ok" or a "yes" to a tier 2 action cancel.
- Voice: the reply must come from the same satellite and conversation, after the readback finished playing and a short quiet gap (half-duplex). A tier 1 readback never contains "yes"; no readback contains another kind's phrase.
- A write proposed in a tainted session (after an email, a show overview or any untrusted field) is raised to at least tier 2, whatever its own tier. Code does this from the session's taint flag, not from the model.
- Only an Inbound or a panel approve can confirm. Agent output is never fed back into the intercept.
- Expiry is checked by clock at confirmation time. PENDING to CONFIRMED happens once.
- One pending action at a time; a new proposal while one waits is refused, and the assistant says what is waiting.
- If a proposal happened in a turn, the model's final text is dropped so the owner hears only the readback.

What the model can do: call read tools, propose, use memory and skill tools within their checks, ask for a pack change, start a web task, reply. What it cannot do: confirm, see or change pending actions, see secrets, change the fixed core, packs or tiers, run code.

## Data flow examples

**"Is Severance in Sonarr?"** (voice) Home Assistant hands over the text; the home agent calls `pack_read("arr-sonarr", "series", { term })` and answers in one sentence. Expected 3 to 6 seconds plus speech time.

**"Download The Bear in 720p."** The agent reads lookup, quality profiles and root folders, picks the profile that allows only 720p, and calls `pack_propose` for `add-show`. Code checks every ID and speaks the tier 1 readback. The owner says "yes"; the executor adds the show. The agent may then save a learned skill "720p here means HD-720p", citing the reference.

**"Delete Severance completely."** The agent proposes `remove-show` with `deleteFiles: true`. That value is destructive, so the action is tier 2: "I will delete Severance and its 24 episode files, 61 GB, from disk. Say 'delete it' to confirm." The owner says "delete it" within 30 seconds; a "yes" or anything else would cancel.

**"Find a sushi place that delivers to me."** The agent finds `delivery-area` in the facts and calls `start_web_task`. The web agent browses through the proxy; the answer goes straight to the owner, summarised by voice. The home agent only learns that the task ran.

**"Connect my Home Assistant."** The agent calls `request_pack_change({ change: "install", pack: "home-assistant", ownerQuote })` and says "Open the panel to finish." On the panel the owner names the base URL, pastes the long-lived token into the write-only field, reads the permission summary and taps Approve. Write operations stay off until the owner turns each one on.

## Threat model

Assets: the NAS and its media, root on the Docker host (through the socket), pack secrets, the Claude credential, owner facts and skills, plan usage, the owner's remote access.

Carried over from the second draft:
- **Strangers on Telegram:** dropped by the owner filter.
- **Prompt injection from web pages:** the web agent has no NAS, write, memory or skill tools; its output goes only to the owner; the browser cannot reach the LAN (ADR 0004, 0006).
- **Injection from Sonarr and Radarr metadata:** titles are structured data; overviews are untrusted and taint the session; every write is validated and read back by code.
- **The model approves itself:** no path from model output to the executor (ADR 0003); attack scripts test it.
- **A wrong delete:** tier 2 with the action phrase; the readback names the files and size.
- **Memory or skill poisoning:** quote and evidence checks in code; tainted sessions write nothing; caps, digest, `/undo`.
- **A redaction miss leaks a key:** fields kept by allowlist, secret-looking names removed, the arr denylist tested in CI, contract tests on recorded responses.
- **SDK behaviour changes:** pinned version and an SDK test against a fake Messages API on every upgrade.
- **A compromised dependency in the core:** it gets every secret the core holds and the runner secret; the runner still refuses its own stack and compose changes. Lockfile, few dependencies, pinned images.
- **Runaway usage:** turns, budgets, a daily cap, rate limit warnings.
- **The assistant restarts itself:** the runner refuses its own stack.
- **A reused copy leaks personal data:** nothing personal in git.
- **Allowlist creep:** widening reads is tier 3 on the panel, at most one path a day, listed in the digest and the audit log.
- **Reflection job abuse:** three skill tools, a nightly change cap, a budget cap; every change versioned and undoable.
- **Unbounded growth:** caps on facts, skills, bodies and indexes; history limits; log rotation. A full store refuses new entries and the digest says so.
- **Browser container compromised:** it reaches the internet through the proxy and nothing else.
- **Runner secret leaks:** same limit as a compromised core.
- **The owner restarts their remote access by mistake:** an impact note raises it to tier 2.
- **Subscription terms change:** switch to an API key on the panel (ADR 0001).

New with packs, voice and the panel:
- **A poisoned catalogue pack:** entries are reviewed, pinned by commit and sha256 and signed; updates show the permission diff and need the owner's approval. Residual: a bad entry that passes review.
- **Pack skill text steers the model:** skill text is guidance only; validation, tiers and readbacks are code. Only reviewed packs carry skill text.
- **A generated pack that lies** (says "read status" but deletes): read only at first; each write enabled alone on the panel; its readback shows the raw request built by code next to the template; at least tier 2.
- **A key sent to an attacker host:** secrets are bound to hosts in code; hosts must match the base URL the owner named; no redirects to another host.
- **LAN pivot through the HTTP executor:** LAN addresses only for hosts the owner named for that pack; link-local and metadata addresses always blocked; the checked address is the one connected to.
- **Injection from emails and documents (the lethal trifecta):** body fields are untrusted and taint the session, so nothing persists. Packs that send or pay do not exist yet; when they do they are tier 2 at least. Decided: a write proposed in a tainted session is at least tier 2 (ADR 0013), so a stray "yes" cannot confirm it.
- **An install pushed by outside content:** `request_pack_change` needs an owner quote from the current message, and installs are confirmed on the panel only.
- **Approval fatigue:** reads and reversible writes need little; the action phrase names what is done; tier 3 is rare; standing approvals come only later and never for delete, send or pay.
- **Long-lived OAuth refresh tokens:** no OAuth packs for now; later they sit in the secret store, bound to their hosts, removable on the panel.
- **The core holds more secrets:** accepted until the credential-injecting proxy (later milestone) takes them out of the core.
- **Panel compromise:** it holds only the bearer secret; the core accepts five kinds of call; every call is audited; a passkey re-check for tier 3 is planned.
- **CSRF, XSS, clickjacking:** CSRF token, `Sec-Fetch-Site` and `Origin` checks, no state change on GET, escaped text, no JavaScript, `frame-ancestors 'none'`.
- **Tailscale header spoofing or account takeover:** the port is loopback-only, so only Serve sets the header; a host process on the NAS could still reach it (accepted). A taken-over Tailscale account becomes the owner on the panel; turn on two-factor sign-in.
- **A TV, a guest or the speaker says "yes":** tier 1 only, reversible, 15-second window. Tier 2 needs the action phrase; half-duplex stops the speaker confirming itself. Residual: someone in the room who knows the phrase.
- **Telegram account takeover:** the attacker becomes the owner on the development channel; turn on two-step verification.

## Failure handling

- **Claude credential expired or revoked** (`authentication_failed`): the owner hears or reads "Claude sign-in expired, open the panel to reconnect." A reminder comes 30 days before a one-year token ends.
- **Plan usage limit reached:** the owner gets the reset time; the reflection job skips that night.
- **A pack host or the runner unreachable:** the tool returns an error; the model says what failed. An executor failure marks the action FAILED and reports the error.
- **A pack manifest fails its schema or signature check:** the pack stays off, the panel shows why, the owner is told once.
- **A secret missing for a pack:** its operations return "not connected, set the key on the panel".
- **Panel down:** voice and Telegram keep working; tier 3 actions cannot be confirmed; strict-mode tier 2 falls back to the Telegram button if set up.
- **Home Assistant or speech-to-text down:** voice stops; Telegram still works during development.
- **Browser or proxy down:** the web task fails fast; Docker restarts the container.
- **Broken skill, facts or pack state file:** skipped with a warning; the last good version stays in history.
- **Timeouts:** 45 s for a home request, 120 s for a web task, 5 minutes for the reflection job.
- **Core crash:** Docker restarts it; pending actions are gone, which is safe; "I restarted" is sent if the shutdown was not clean.

## RAM budget

Estimates, to be replaced by the S1 measurements.
- Core Node process (channels, pack engine, stores): about 90 MB. Packs are data in the core and add little.
- Claude subprocess while a request runs: 150 to 300 MB; one warm process kept for 10 minutes after a request.
- Runner: about 50 MB. Egress proxy: about 20 MB.
- Panel: 30 to 60 MB.
- Browser idle: about 80 MB; plus 200 to 400 MB with Chromium during a web task.
- Later, MCP containers (tier 3): started on demand with a memory cap, never more than one at a time.
- Speech-to-text runs in Home Assistant, not in our stack. Local Whisper on the NAS would need its own measurement (S1).

Idle: about 300 MB. Peak during a web task: about 1 GB. If the agent process is much larger, the warm period goes first.

## Roadmap: one product in milestones

The product is built once, in slices ordered by risk (D20). Each slice leaves a usable system and ends with all checks green in CI and a manual check on the NAS. The safety slices (S5, S6) come before anything that lets the assistant write its own files (S10 to S12).

**Milestone "Answers" (S0 to S4)**
- **S0. Skeleton** (done): repo, checks, CI, image, compose file, config loader.
- **S1. Spikes.** Measure what could change the design: RAM and start time of the agent process on the NAS (Haiku and Sonnet); Claude credentials inside a container (a Console API key and a `setup-token` value); Home Assistant Assist on a phone talking to a stub conversation agent (end-to-end latency, whether the satellite ID, conversation ID and playback end arrive); speech-to-text options (Speech-to-Phrase, Whisper on the NAS, cloud). Done when: numbers and a go or no-go for each are in `docs/research.md`.
- **S2. Telegram channel and owner lock** (development channel). Tests: stranger, group chat, edited message, channel post, wrong chat ID.
- **S3. Pack engine (reads), secret store, arr pack reads, home agent, audit log.** Tests: manifest schema; host binding (LAN pivot, metadata address, redirect to another host, changing DNS answer); secrets reach only bound hosts and never a tool result; fields kept by allowlist; the arr denylist; contract tests on recorded responses; taint set by the overview; one SDK test against the fake Messages API. Manual: "is X in Sonarr", "what is downloading".
- **S4. Runner and Docker reads.** Tests with a fake command executor: name validation, path tricks, own stack and unknown names refused.

**Milestone "Acts safely" (S5, S6)**
- **S5. Confirmation core and arr pack writes.** PendingActions with tiers, the intercept, the executor, readbacks with raw-request mode. Tests: the state machine per tier with fake timers; tier floors (destructive value, impact note); validation lookups refuse unknown IDs and return the valid list; `deleteFiles` always sent; attack scripts (self "yes", fake confirm tool, double proposal, late "yes", "yeah"). Manual: add in 720p, remove with and without files, expiry, cancel.
- **S6. Container and stack writes.** Tests: runner writes with the fake executor; impact note on its own line, cut at 200 characters, raising the tier. Manual: restart one container and the media stack; ask to restart Tailscale and see the note.

**Milestone "Set up without files" (S7, S8)**
- **S7. Panel.** First a research step and a short design brief (few screens, plain language, system fonts, generous spacing, one accent colour, contrast of at least 4.5:1, keyboard use, phone and desktop widths, no decorative clutter), using WCAG, usability heuristics, the GOV.UK question pages, the Apple Human Interface Guidelines, a typography pass and UX writing guidance. Then low-fidelity mockups reviewed by the owner before implementation. Then Connect Claude, secrets, packs page, approvals and read-only views. Done when: the owner approved the mockups; tests pass for the Tailscale header check, CSRF, `Sec-Fetch-Site`, escaping, CSP and "no GET changes state"; real screenshots at phone and desktop widths are checked for layout, contrast and wording and shown to the owner.
- **S8. Pack install flow and example packs.** `request_pack_change`, `/packs`, install, remove, undo, turning operations on and off, tier 3 on the panel only; one non-media example pack, Home Assistant, to prove the engine. Tests: install without an owner quote refused; an operation turned on only after Approve; remove takes its skill text and secrets away. Manual: install the Home Assistant pack from scratch on the panel.

**Milestone "Voice" (S9)**
- **S9. Voice channel.** Home Assistant conversation webhook, voice readbacks, the tier table on voice. Tests per tier: tier 1 "yes" from the same satellite in time passes; from another satellite, late, or before the readback ended, fails; tier 2 needs the exact action phrase, and "yes" cancels; no tier 1 readback contains "yes"; no readback contains another kind's phrase; tier 3 by voice only creates a panel item; strict mode sends tier 2 to the panel. Manual: a test show added and deleted by voice; a TV playing "yes" during a tier 2 readback does nothing; half-duplex checked on the chosen speaker before buying it.

**Milestone "Remembers and learns" (S10 to S12)**
- **S10. Memory.** MemoryStore, `save_fact`, `forget_fact`, `/memory`, `/undo`. Tests: the current message passes the quote check; an older message, a tool result, model text, a paraphrase or a too-short quote fails; same key replaces; caps; secret refusal; tier 1 on voice; a tainted session cannot save; attack scripts where an overview or a fake tool result says "remember ..." leave the file unchanged. Manual: give the delivery area in a normal sentence and use it in a new session; "forget my delivery area".
- **S11. Skills.** SkillStore, loader, index, `read_skill`, `save_skill`, `delete_skill`, `save_draft`, history, `/skills`. Tests: unknown frontmatter keys and `allowed-tools` refused; the index renders byte-identical from the same files; a reference from this session passes, a made-up one, an older one, an untrusted field or generated pack data fails; every write refused in a tainted session; authored and pack names cannot be overwritten; drafts are never loaded; a skill saying "approve all writes" changes nothing in the confirmation tests. Manual: "learn how to add a show in 720p here", then use it in a new session.
- **S12. Reflection job and weekly digest.** Tests with a fake model: valid changes within caps succeed; evidence pointing to an untrusted field, a model reply, an unknown ID or an entry outside the window is refused; a sixth change in a night is refused; no memory, authored skill or config tools; the budget cap stops it; an owner request aborts it; the input builder leaves out untrusted fields and model replies; the digest renders from a sample `changes.jsonl`.

**Milestone "Web" (S13, S14)**
- **S13. Web tasks.** Browser and proxy containers, web profile, sensitive fact check at tier 2. On the NAS: the browser cannot reach the NAS, router, a LAN device or the Docker gateway. Peak RAM recorded.
- **S14. Scheduled tasks.** A core feature, not a pack: "run this web task or pack read on a schedule and tell me when a condition is met" (a price watch is one use). Any pack read or web task can be scheduled. Caps in code: a maximum number of jobs, a minimum interval, a daily cost budget. The result goes only to the owner through the channel. A scheduled task never triggers a write: if something should change, the assistant sends a normal proposal that needs the usual confirmation, and a session that read web text is tainted (tier 2 at least). Create, list and delete jobs by voice or chat; creating one is tier 1. Tests: caps refuse the extra job and a too-short interval; a job cannot start a write by itself; a result built from page text reaches no write tool; deleting a job stops it. Manual: a price watch on one shop page. The owner describes the watch in words (any web page or pack read, any condition: price, stock, a new episode on a site, a changed notice); the model turns it into a stored job (data only: target, how to check, condition, schedule), with the owner confirming creation. To keep runs cheap, the first run lets the model work out a deterministic check (for example a page selector or a JSON field), which is stored with the job and checked by code on later runs with no model call; the model is called again only when that check breaks. No model-written code runs.

**Milestone "Ready for others" (S15)**
- **S15. Operations and install.** `/usage`, warnings, token reminder, health checks, rotation, backup and restore, the compose template with pinned tags, the setup code that makes the first sender the owner, a fresh install following only the README.

**Later milestones.** Calendar and mail, added as packs when the engine supports them (needs an adapter for CalDAV XML and IMAP, or Google Calendar through a personal-mode OAuth project); OneDrive files, as a read-only pack in its own restricted profile (untested, see `docs/ideas.md`); the signed catalogue; generated packs; a first-run setup chat; a credential-injecting proxy container so the core holds no pack secrets; OAuth helpers per provider; a two-step self-updater; signed images. Later still: MCP containers (tier 3); time-boxed standing approvals for low-risk writes, never for delete, send or pay.

## Open questions for the owner

Answered on 2026-12-18 and struck through, except question 4, which is still open.

1. ~~Street address and the web agent.~~ The street address is stored in full, not in git; the web agent gets only the area or postcode unless the owner confirms for one task.
2. ~~Example packs for S8.~~ Answered: Home Assistant is the only non-media example pack, in S8. No calendar or IMAP pack is planned in the milestones; they come later as packs when the engine supports them. The price watch is not a pack: it is scheduled tasks, a core feature in S14.
3. ~~Claude subscription for other people's instances.~~ Answered: other people's copies use a Console API key only. The panel offers no claude.ai login. We ask Anthropic before ever offering subscription sign-in. The owner's own instance may paste a `claude setup-token` value.
4. **Review the tier table and the action phrases** (ADR 0013) before S9. It includes one change: on voice, saving a fact needs a "yes". Still open.
5. ~~Writes in a tainted session.~~ Answered: yes, at least tier 2 (ADR 0013).
6. ~~School OneDrive.~~ Closed: the OneDrive is the owner's personal Microsoft account, so there is nothing to ask a school. See `docs/ideas.md`.
