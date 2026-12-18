# Ideas for later

Add to this list whenever something good comes up. Nothing here is promised.

- **Other model providers.** Version 1 uses Anthropic only (subscription token or API key). Others could follow behind the same agent runner interface, if the safety tests pass the same way.
- **Setup wizard.** A first-run chat that asks for the basics. Not needed now: the assistant asks for missing facts when a task needs them. Could help people who reuse the project.
- **Create a quality profile.** A write kind for when no profile fits ("no profile allows 720p, create one?"), with a readback of the allowed qualities. Today the assistant asks instead.
- **Write operations defined in config.** Each one an API operation plus a readback template and tests, added only through git and CI, so new write powers need no new code. The assistant can already draft one with `save_draft`.
- **Pinned third-party MCP servers, read only.** Only if pinned by digest, on their own network, with writes still through our executor (ADR 0010). Servers that ask questions back could route them to Telegram through the SDK's elicitation callback (not checked yet).
- **Tool search.** Turn it on for the home profile once it has more than about ten tools.
- **Own wake word.** Train a custom name instead of "hey jarvis" or "okay nabu".
- **More languages.** The owner speaks English; German or others would be a bonus.
- **More write actions.** Added one at a time, each with tests and a confirmation.
- **Second room speaker.** A cheap satellite for another room.
- **Long answers to the phone.** Speak a short summary and send the full menu or list to Telegram.
- **Yes and No buttons.** Telegram buttons under each readback, bound to the action ID, as a second way to confirm next to typing "yes".
- **Download finished messages.** Tell the owner when a show or movie finishes downloading, or when a download is stuck.
- **More write actions for downloads.** Pause, resume or remove items in qBittorrent and SABnzbd, approve Seerr requests. Each one with a readback and a "yes".
- **Web answer to action, with the owner in between.** After a web task, offer "add this movie?" as a normal proposal built from the owner's own reply, never from page text.
- **Skills for the web agent.** Authored how-tos for sites the owner uses often. Learned web skills stay out, since web text is never evidence.
- **Share authored skills.** A folder of authored skills that people who run their own instance can copy.
- **Remember past orders and what was watched.** Needs a clear source rule like owner facts have today.
- **Usage report.** A weekly line with requests, plan usage and the slowest answers, added to the weekly digest.
- **Self-update with a safe path.** Let the assistant update its own stack through a two-step restart that survives the core going down.
- **Cheaper web tasks.** Try Haiku for simple lookups (opening hours, prices) and keep Sonnet for long pages, once real numbers exist.

## Done or moved into the design

- ~~Long-term memory~~: now owner facts and skills in version 1 (ADR 0009).
- ~~Notes by chat~~: replaced by owner facts, saved from the owner's own words without a confirmation (ADR 0009).
- **Improvement proposals from measured evidence.** When the assistant sees, from code-measured facts (timings, exit codes, counts), that another existing tool or approach is faster or more reliable, it sends the owner a proposal with the numbers. New tools or scripts are only added after the owner approves, through git. Free text from tools, packages or web pages never counts as evidence.
- **Payments.** Not in version 1. If ever added: a single-use or spending-limited virtual card kept in code only, never shown to the model, typed only on a checked shop domain after the owner's "yes" in Telegram, in its own tested slice. Until then the assistant sends the checkout link and the owner pays.
