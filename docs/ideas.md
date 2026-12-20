# Ideas for later

Add to this list whenever something good comes up. Nothing here is promised.

- **Other model providers.** For now Anthropic only (Console API key or a `setup-token` subscription token). Others could follow behind the same agent runner interface, if the safety tests pass the same way.
- **Create a quality profile.** A write kind for when no profile fits ("no profile allows 720p, create one?"), with a confirmation of the allowed qualities. Today the assistant asks instead.
- **Questions from MCP servers.** When tier 3 MCP containers exist, servers that ask questions back could route them to the owner through the SDK's elicitation callback (not checked yet).
- **Tool search.** Turn it on for the home profile once it has more than about ten tools.
- **Own wake word.** Train a custom name instead of "hey jarvis" or "okay nabu".
- **More languages.** The owner speaks English; German or others would be a bonus.
- **More write actions.** Added one at a time, each with tests and a confirmation.
- **More rooms.** A cheap Room speaker or a spare phone for another room (our own Room speaker program, ADR 0016).
- **Long answers to the phone.** Speak a short summary and send the full menu or list to Telegram.
- **Download finished messages.** Tell the owner when a show or movie finishes downloading, or when a download is stuck.
- **More write actions for downloads.** Pause, resume or remove items in qBittorrent and SABnzbd, approve Seerr requests. Each one with a confirmation and a "yes".
- **Web answer to action, with the owner in between.** After a web task, offer "add this movie?" as a normal proposal built from the owner's own reply, never from page text.
- **Skills for the web agent.** Authored how-tos for sites the owner uses often. Learned web skills stay out, since web text is never evidence.
- **Remember past orders and what was watched.** Needs a clear source rule like owner facts have today.
- **Usage report.** A weekly line with requests, plan usage and the slowest answers, added to the weekly digest.
- **Self-update with a safe path.** Let the assistant update its own stack through a two-step restart that survives the core going down. Now a later milestone in the roadmap.
- **Scheduled tasks (price watch).** "Tell me when this drops below 200 francs": a generic scheduler that runs a web task or a connector read on a schedule and notifies the owner when a condition is met. Not a connector. Caps on the number of jobs and on frequency; results go through the channel; no write without the normal confirmation. Planned for S14.
- **OneDrive files.** Reach the owner's files for school projects without moving them to the NAS. The OneDrive is the owner's personal Microsoft account, not a school tenant, so the school consent block does not apply. Should work with a one-time personal app registration (a client ID) made by the owner, then the device-code flow or the rclone route. Untested. File content is untrusted text: read in its own restricted profile with no write tools.
- **Calendar and mail connectors.** Added later as connectors when the engine supports them: needs an adapter for CalDAV XML and IMAP, or Google Calendar through a personal-mode OAuth project. Mail bodies would be untrusted fields. Not in the milestones.
- **Passkey for tier 3.** A passkey check on the Dashboard before installs and key changes.
- **Spoken PIN or random words.** Other tier 2 options if the action phrase proves too weak (ADR 0013).
- **Home Assistant link to the Dashboard.** A sidebar link in Home Assistant that opens the Dashboard.
- **Host control for more platforms.** launchctl, brew services and Windows services connectors, only on demand (ADR 0015).
- **Adapters with code.** A QuickJS WebAssembly sandbox for connector code, only if a real connector needs it (ADR 0017).
- **Cast, Sonos, Bluetooth and HomePod outputs.** HomePod over AirPlay is experimental and output only (ADR 0016).
- **Wake word on the Talk page.** Push-to-talk first; a wake word needs a local engine.
- **Speech engine comparison.** Measure latency and action-phrase accuracy of browser, whisper.cpp and cloud engines.
- **Signed images.** Sign release images (for example with cosign) and check them before updating.
- **Cheaper web tasks.** Try Haiku for simple lookups (opening hours, prices) and keep Sonnet for long pages, once real numbers exist.

## Done or moved into the design

- ~~Long-term memory~~: now owner facts and skills (ADR 0009).
- ~~Setup wizard~~: now a first-run setup chat in a later milestone, with the Dashboard for keys (ADR 0012).
- ~~Write operations defined in config~~: now connectors (ADR 0011), installed by the owner on the Dashboard instead of through git.
- ~~Pinned third-party MCP servers, read only~~: now trust tier 3 in a later milestone (ADR 0011).
- ~~Yes and No buttons~~: now the Telegram button for strict mode (ADR 0013).
- ~~Share authored skills~~: now skill text inside catalogue connectors (ADR 0011).
- ~~Notes by chat~~: replaced by owner facts, saved from the owner's own words without a confirmation (ADR 0009).
- **Improvement proposals from measured evidence.** When the assistant sees, from code-measured facts (timings, exit codes, counts), that another existing tool or approach is faster or more reliable, it sends the owner a proposal with the numbers. New tools or scripts are only added after the owner approves, through git. Free text from tools, packages or web pages never counts as evidence.
- **Payments.** Not planned for now. If ever added: a single-use or spending-limited virtual card kept in code only, never shown to the model, typed only on a checked shop domain after the owner's "yes" in Telegram, in its own tested slice. Until then the assistant sends the checkout link and the owner pays.
- ~~**Connector gallery.** later.~~ Now required before the sibling uses the product (ADR 0012 amendment, S15): a page in the Dashboard where the owner browses reviewed connectors with a plain description, sees what each could read or change, and switches on the ones they want. Needs the signed catalogue.
- **Watches for anything on the web.** Beyond prices: stock, new episodes, changed notices, new listings. Same scheduler (S14), with the learned deterministic check to keep runs cheap.
- **Install an app by asking** (owner asked, 2026-12-19). "I want to use Mealie": the assistant drafts a compose stack, code refuses dangerous settings (privileged, host network, the Docker socket, folders outside the app's own), the owner approves image, folders and ports on the Dashboard, then it starts it and drafts the connector. Done by voice and confirmed on the Dashboard, like a connector. Docker installs only; needs its own ADR because ADR 0005 limits the runner to existing stacks. Suggested 2026-12-20, to settle in that ADR: a second helper (installer) with its own password and switch, set up the same way as the Docker helper, so restart and update never gain the right to write stacks.
- **Web search back on, and as a button** (owner asked, 2026-12-19). Run the browser and filter containers on the NAS (not yet tried on x86; up to about 1 GB of memory), and let the owner turn web search on from the Dashboard instead of typing commands. The assistant is offered web tasks again once it is on. It then browses for one-off questions and only offers a connector for what is needed again and again (already in its instructions, used only while web tasks are on).
- **Links sent to your phone by voice** (owner, 2026-12-20). The speaker never reads an address: it says where the thing is and offers "want it on your phone?", then sends the link through a connected messaging way. Needs the Dashboard's outside address as a setting. Links to web pages only if that exact address was seen on a page it read.
- **Voice and connectors** (suggested 2026-12-20, not decided): a connector that only looks things up and needs no key could be turned on by saying yes; one with a key or that changes things stays on the screen.

## To plan properly before building (owner asked, 2026-12-20; grill first)

- **Routines.** The owner's words plus a time or an event; when it fires, the assistant works through it with its connectors, so a new idea needs no new code. Suggested, not decided: changes wait for the owner's "yes" unless a specific action was allowed when the routine was made; timed routines run at most daily under a shared daily limit; "when X happens" is checked by code and only then costs a model run.
- **Run code in a sandbox, as a skill** (the owner very much wants this). When a task needs real calculating or sorting, the assistant writes a script, runs it in a locked box with no files, network or passwords, and can keep it with a skill to reuse, also from a routine. To settle: what goes in and out (connector reads handed in, plain data back), the engine (ADR 0017 names QuickJS in WebAssembly), and how a kept script is checked, since one written after reading outside text could be planted.
