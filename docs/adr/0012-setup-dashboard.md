# 0012. A small web Dashboard for setup, connectors, secrets and tier 3 approvals; not a chat

Status: accepted in principle by the owner, 2026-12-18. Amends ADR 0003 (a second place that may confirm) and the design goal "the core listens on no port". Amended 2026-12-19 (fourth draft): localhost, setup login, Talk and Rooms and audio pages, gallery, backup, native update.

## Context
Voice is the main channel of the finished product; Telegram is for development and testing. Some things do not fit voice: connecting the Claude account, entering an API key for a connector, reviewing what a connector may do, looking at saved facts and skills. Today these mean editing files on the NAS and pasting tokens into them, which a non-technical owner cannot do. Secrets must also never pass through the model, so they cannot be typed into chat or spoken. The owner wants risky actions confirmed by voice (ADR 0013), not by opening a website, so the Dashboard is mainly for setup.

## Decision
A small web control Dashboard in its own container, built in its own slice after the safety slices and before the voice slice.

**What it is for**, in order of importance:
1. **Setup.** A plain "Connect Claude" page (below), and connecting integrations: install a connector, name its base URL, enter its keys.
2. **Connectors.** Installed connectors and available connectors with trust tier and a permission summary built by code. Install or remove creates a pending tier 3 action. Turning an operation off is immediate; turning one on is a pending tier 3 action.
3. **Secrets.** One write-only field per connector secret, stored in the core's secret store, never shown again except the last 4 characters, never visible to the model.
4. **Approvals**, only where voice is not used: tier 3 actions always, and tier 2 actions when the owner turned on strict mode (ADR 0013). Approve and Deny are tied to the action ID; Approve calls the same `confirm(id)` as the chat intercept, so the Dashboard can never run a write by itself.
5. **Read-only views:** owner facts (with delete), skills (view, delete, undo), the last 200 audit entries, usage. A strict mode switch: turning it on is immediate, turning it off is a pending tier 3 action.

**Connect Claude page.** Plain steps and two fields. The product offers no claude.ai login: Anthropic's legal page does not allow third-party developers to offer it, and says developers may not collect or intermediate Claude.ai credentials (research D19).
- **Claude subscription token.** The page says: "Run `claude setup-token` on a computer with Claude Code, then paste the result here." It says where the token goes: into the core's secret store, never shown again (only the last 4 characters), never visible to the model. The owner uses their own token for their own copy; the page notes it lasts one year.
- **Console API key.** A separate write-only field, with the same storage rules. Anthropic's legal page allows customers to configure their own API key for their own use, and the Agent SDK overview asks developers to use API keys. For other people's copies the page recommends this one: it works for anyone, including people without a computer that has Claude Code.
- ~~Open research item: sign in to the subscription from the Dashboard by relaying Claude Code's login URL and code.~~ Closed by the owner's decision of 2026-12-18: not offered.

**Shape and security:**
- Plain server-rendered HTML forms, no client JavaScript. It holds no API keys of its own.
- It talks to the core over a new internal Docker network with a bearer secret. The core accepts only: read views, create a proposal, approve or deny by action ID, set a secret (including the Claude credential), set strict mode on.
- Reachable only through Tailscale Serve, which proxies to a port bound to loopback on the NAS. No LAN port. The Dashboard checks the `Tailscale-User-Login` header against the owner's login from config. This is safe only while the port stays loopback-only: Tailscale strips these headers from incoming requests, but anyone who reaches the port directly can set them.
- A CSRF token on every POST; requests with `Sec-Fetch-Site: cross-site` or a foreign `Origin` are refused; no GET changes state.
- All untrusted text (connector descriptions, titles, audit text) is shown escaped, as plain text.
- `Content-Security-Policy` with `script-src 'none'` and `frame-ancestors 'none'`.
- Later: a passkey re-check before tier 3 actions.

**Look and feel.** The Dashboard must look clean, professional and simple, not like a generic template. The slice starts with a research step and a short design brief: few screens, plain language, system fonts, generous spacing, one accent colour, contrast of at least 4.5:1 for normal text (WCAG AA), everything usable by keyboard, phone and desktop widths, no decorative clutter, one task per page where possible. Sources to open in that step include WCAG, the Nielsen Norman usability heuristics, the GOV.UK design system's question pages, the Apple Human Interface Guidelines for general principles, a typography pass and UX writing guidance for the words on screen. Low-fidelity mockups go to the owner for review before any implementation. After implementation, real screenshots at phone and desktop widths are checked for layout, contrast and wording and shown to the owner. These are done-checks of the slice. The look never weakens the security design: still no JavaScript and no secrets shown.

**Out of scope:** editing connector operations in the browser, editing skill text, chat in the browser, general config editing, push notifications, more than one user, public access, LAN access without Tailscale, a Home Assistant Dashboard (maybe a link later).

**Secrets never through the model:** text that looks like a secret, typed or spoken, is refused with a pointer to the Dashboard.

## Alternatives
- **Home Assistant's frontend.** Add-on ingress exists only on Home Assistant OS ("Container installations don't have access to apps"), and a custom Dashboard is a JavaScript web component with its own auth questions.
- **Generic tools** (a file browser, code-server, Dockge). They edit files, not secrets bound to hosts, and they would give the owner raw access to config the core trusts.
- **Telegram only.** Secrets typed into chat would reach the model and Telegram's servers; a non-technical owner would still edit files for the Claude credential.
- **Approvals on the Dashboard for every risky write.** Safe against a TV or a guest, but the owner does not want to open the phone to delete a show. Kept as strict mode (ADR 0013).

## Consequences
- One more small container, about 30 to 60 MB of RAM (estimate, to be measured).
- The goal "the core listens on no port" becomes "the core listens on one port, on an internal network that only the Dashboard reaches".
- A compromised Dashboard container could create and approve tier 3 actions. Mitigations: it holds only the bearer secret, the core accepts a short list of calls, the audit log records each one, and a passkey check is planned for tier 3.
- If Tailscale runs in its own container, Serve must be able to reach the NAS loopback port. Not checked on this NAS.
- The install for a non-technical owner gets simpler: no secrets folder to fill by hand (the design's install target).

## Amendment 2026-12-19 (fourth draft)
- **Localhost.** The Dashboard also works on `localhost` of the machine it runs on. Tailscale becomes optional: it is the way to reach the Dashboard from a phone with HTTPS (research D24).
- **Claiming the Dashboard.** The first person to open the Dashboard creates the login (username and password), as Sonarr and Radarr do. This replaces the one-time claim code of the first draft (owner decision 2026-12-19). The code is spent on first use. ~~The Dashboard checks `Tailscale-User-Login` against the owner's login~~ is now one of two ways to identify the owner: the Tailscale header where Tailscale serves the Dashboard, the claimed session cookie otherwise.
- **Talk page.** A page with JavaScript for push-to-talk, on its own path or origin with `script-src 'self'`. ~~CSP `script-src 'none'`~~ stays for the setup pages only; it would otherwise forbid the Talk page. The Talk page holds no secrets and can only send the owner's text to the core like a channel. The Connect Claude page, secrets, connectors and approvals stay script-free.
- **Rooms and audio page.** Lists every audio input and output with machine, type and online state; a room picker; a play-test-sound button and a live mic level; a calibration button that plays a tone and measures whether and when the chosen microphone hears it; speech engine choice with a plain line on privacy and cost; push-to-talk or wake word (ADR 0016). It also shows the sandbox self-test result (ADR 0006).
- **Connector gallery.** Moves from "later" to required before the sibling uses the product. It still depends on the signed catalogue.
- **Backup.** A button that makes one file with facts, skills, connector choices and the audit log. Secrets are left out or the file is locked with a passphrase (the choice is open).
- **Update notice and button.** The Dashboard shows "version X is available" with the release notes. Installing is a tier 3 pending action approved on the Dashboard only (also from the tray helper on a native install), never by voice or the model, never silently. Docker installs update through a separate `updater` container that may touch only the assistant's own stack; native installs through the tray helper, outside the agent's reach (ADR 0015, research D27). The old text "the assistant cannot update or restart itself" stays true: it can only tell the owner an update exists.
- **Risk.** A script-bearing page is a new surface. Its CSP, an origin separate from the setup pages and the "no secrets on it" rule are tested; the S7 slice gets these tests.

## Sources
docs/research.md, D17 and D19.

## Amendment 2026-12-19 (first build, S7 part 1)
- **In the core process for now.** The Dashboard runs in the core's process, on its own port, behind one seam: it asks `ClaudeConnection` (and later other small interfaces) and never reads a secret back. Splitting it into its own container with a bearer API stays possible behind the same seam; it was not done first because one process is simpler to test and uses less memory. The port is published on `127.0.0.1` only.
- **Built so far:** create the login (first visitor, 12 characters or more), log in and out, sessions in memory for 7 days, a form token on every POST, host-name check against DNS rebinding, strict origin check (the full address including the port, or `Sec-Fetch-Site: same-origin`; ordinary forms only; 16 KB limit), strict headers with no scripts, Connect Claude (subscription key or API key, wrong shape refused, stored in the secret store, read fresh by the agent on every request, so no restart), every login and key change in the audit log (never the key), `Secure` and `__Host-` cookies when the request came over HTTPS, the owner check on the `Tailscale-User-Login` header (config `dashboard.ownerTailscaleLogin`), connection limits.
- **Guessing.** Not one global lock (anyone who can reach the page could keep the owner out for good). A device that logged in before has a device cookie and its own counter: five wrong tries lock that device for a minute. Everyone else shares one slow lane, one try every two seconds. The password hash is scrypt with N=2^16, computed without blocking the server.
- **First visit.** The first person to open the Dashboard creates the login (owner decision: like Sonarr, no setup code). A security review pointed out that until then anyone who can reach the port can do it. What limits that: the port is published on this computer only, the host-name and origin checks, the Tailscale owner check, and a damaged login file stops the start instead of reopening the setup. The owner opens the Dashboard right after install. A browser container that is fully hijacked could still reach the port from inside Docker; accepted for now, to be removed when the Dashboard moves to its own network.
- **Pages so far:** Home (problems first), Claude, Connectors (read only: what each may do; turning one on or off comes with the install flow, S8). Home shows only what is real: "Key saved" and "On" are not live checks yet.
- **Also:** What it knows (facts, skills, watches; read only) and History (requests against the daily limit, and a list of changes: finished actions from the audit log with how you said yes, and what was remembered or learned). Finished actions are now written to the audit log by the core: proposed, started (written before the change; if it cannot be written the action does not run), then ok or failed.
- **Review of parts 2 and 3 (2026-12-19), fixed:** actions that were cancelled, ran out of time or were refused are audited too and show in History with the reason; the daily request cap and the usage day now follow the owner's time zone (a container usually runs in UTC); the Connectors page says "Installed" and "Not checked live yet" instead of "On"; pages split into one file each under `src/dashboard/pages/`; the snapshot code moved to `src/dashboard/snapshots.ts`. Known gaps: an action that crashed halfway leaves a "started" line with no end and History does not show it; History cannot page past the newest 50; no per-connector health yet.
- **Needs your OK (S7 part 4):** shows the one waiting change with who asked, how long is left and the assistant's note (marked as its words); Approve and Don't do it post the action id with the form token; the answer is a fixed sentence; both are audited as Dashboard calls and the action itself is audited as before. The menu shows a count. Turning connectors on and off, restoring a backup, updating and changing the login will use this page when they exist.
- **Backup (S7 part 5):** last backup, what is inside, where saved, Back up now (audited), the list with Download (the file name is checked against the list, nothing else can be fetched; audited). At most 60 backups; the program never deletes one. Restore from the Dashboard comes later (it must make the running stores reload its files and is a tier 3 action); until then the CLI `src/cli/backup.ts restore` does it. Backup files are named `assistant-YYYY-MM-DD.backup`.
- **Reset.** `node src/cli/reset-login.ts` sets the login aside (kept as `login.json.old`).
- **Not yet:** the other pages of the mockups, the real check that a saved key works (the page says "Key saved", not "Connected", until then), "stay logged in" choice, the logged-out notice, the old `CLAUDE_TOKEN_FILE` mount (tell the owner to delete it after saving a key in the Dashboard).
