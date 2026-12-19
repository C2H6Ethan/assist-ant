# 0011. Capabilities come as integration connectors: data run by a fixed core, never code from the assistant

Status: accepted in principle by the owner, 2026-12-18. Amends ADR 0008 (write kinds), ADR 0009 (evidence and taint) and ADR 0010 (third-party MCP servers). Amended 2026-12-19 (fourth draft) by ADR 0014 and ADR 0017.

## Context
The first and second drafts planned Sonarr, Radarr and Docker tools written in code, with the rule that new powers arrive only as reviewed code through git. The owner wants other people, for example a sibling without git knowledge, to run their own instance and add what they need: Home Assistant, a calendar, files. Connectors are data that the owner or a sibling adds as needed. Many will not want the arr stack at all. They need a way to add a capability without writing code, and the rules of ADR 0003 and ADR 0004 must still hold.

## Decision
A capability is a **connector**: a manifest of data, not code. A fixed core runs every connector with one generic HTTP executor that enforces in code what the manifest declares.

A manifest holds:
- the hosts it may call (the owner names the base URL at install time) and the auth type;
- the secrets it needs, each bound to one or more of its hosts and never shown to the model;
- read operations: method, path template, parameter schema, the response fields to keep, and which of those fields are untrusted free text;
- write operations: method, path template, parameter schema, validation lookups (read operations whose results the parameters must match), a confirmation template, a risk level, and which parameter values are destructive;
- optional skill text, loaded like an authored skill.

The model reaches connectors through two generic tools: one runs a read operation, one proposes a write operation. A proposal becomes a pending action like any other (ADR 0003). An index of the installed operations, one line each, is rendered into the system prompt at session start.

**The fixed core**, which the assistant can never change: the channel and owner filter; the confirmation state machine and the executor with its lint boundary; the confirmation renderer, including the raw-request mode; the connector engine (schema checks, host binding, signature checks, untrusted-field and taint tracking); the secret store and secret injection; the egress rules (no LAN address except hosts the owner named for that connector, link-local and cloud metadata addresses always blocked, no redirect to another host); profile and tool wiring (`tools: []`, the deny hook); provenance checks for memory and skills; budgets and caps; the audit log; the runner verbs.

**Trust tiers:**
- **Tier 0, built-in.** Code and manifests shipped in the image, reviewed and tested in CI. Code is allowed only here. Docker reads and the runner verbs stay built-in code. The Sonarr and Radarr connector is connector 1; it ships in the image but anyone may skip it. Nothing else is a built-in feature apart from the connector engine (and the fixed core, the Docker tools and the scheduler).
- **Tier 1, catalogue.** A small public git repo of reviewed manifests. Each entry is pinned by commit and sha256 and signed with a maintainer key whose public half is in the image. An update needs the owner's approval and shows the permission diff.
- **Tier 2, generated.** At the owner's request the assistant drafts a manifest from an OpenAPI file or documentation. No code. Code checks the schema, that every host matches the base URL the owner named, that secrets are bound to hosts, and dry-runs the GET operations. It starts read only; write operations are enabled one at a time. Its confirmation always shows the raw request built by code (method, host, path, key fields) next to the template text. Its data is never evidence for skills, and it carries no skill text.
- **Tier 3, later.** External MCP servers, only if listed in the catalogue, pinned by image digest, on their own network behind the egress proxy, memory-capped and started on demand. The catalogue classifies each tool as read or write, and writes are wrapped as proposals.

**Never:** executable code written by the assistant that runs without a developer's review. `save_draft` stays as the way to suggest code.

**Taint:** any field a manifest declares untrusted taints the session when it is returned. A tainted session cannot write skills, and saves a fact only after a check, or as the owner's own sentence (ADR 0009, amendment). The arr overview field is the first such field.

**Adding a connector:** the owner asks by voice, chat or on the Dashboard (ADR 0012). A spoken or typed install request needs an owner quote, checked like a memory quote, so outside text cannot start one. Install, remove, update, enabling a write operation and widening reads are approval tier 3, confirmed on the Dashboard only (ADR 0013). The rule "new powers only through git" is relaxed to this flow.

**Approval tier of a connector write:** the higher of the risk level in the manifest and a floor set by code. Floors: a destructive parameter value (for example `deleteFiles: true`) is at least tier 2; any write of a generated connector is at least tier 2; a proposal with an impact note is at least tier 2. The built-in arr connector and the Docker verbs follow the table in ADR 0013, pinned by tests.

**Staging** (milestones in the design's roadmap):
- Early milestones: the connector engine, with the arr tools moved into a connector (reads in the first connector slice, writes in the confirmation slice); the secret store with host binding; then, with the Dashboard, the install flow, `/connectors`, remove and undo, and and one non-media example connector to prove the engine: Home Assistant with a long-lived token (slice S8). ~~Candidates CalDAV or IMAP with an app password and a price watch as example connectors.~~ Superseded by the owner's decision of 2026-12-18: no calendar or IMAP connector is planned in the milestones; they are added later as connectors when the engine supports them (needs an adapter for CalDAV XML and IMAP, or Google Calendar through a personal-mode OAuth project). The price watch is not a connector: it is scheduled tasks, a core feature in its own slice (S14).
- Later milestone: the signed catalogue, generated connectors, a first-run setup chat, a separate credential-injecting proxy container so the core no longer holds credentials, OAuth helpers per provider.
- Later still: MCP containers (tier 3); time-boxed standing approvals for low-risk writes, never for delete, send or pay.

## Amendment, 2026-12-19: drafted connectors (owner's answers)
- **All actions on at turn-on.** ~~It starts read only; write operations are enabled one at a time.~~ Too much to ask of a user. Every change still needs a set phrase and shows the raw request, so the owner can refuse it then.
- **Every look-up is tried** when the connector is turned on (and at drafting when no key is needed), and failures are shown. A change is never tried.
- **It repairs itself.** A new version whose only differences are look-ups on the same address and key header applies at once and the owner is told; anything else waits for approval. So does every repair in a conversation that has read outside text, and every repair that adds a look-up.
- **First tips.** The helper that reads the documentation also returns a few lines on calling the service well; they pass the same second look as the nightly notes and are shown and deletable like them.
- **Documentation from the web** may be read when drafting or repairing, by a separate helper that only has web search, knows nothing about the owner and returns only a manifest, so page text never enters the conversation. A misleading page can shape a draft, so the owner still checks the address and the actions.
- **Notes** may be learned for a drafted connector from what was sent, whether it worked and the shape of the answer (empty, how many, which fields), never from its text or numbers. ~~Its data is never evidence, and it carries no skill text.~~ Notes belong to that connector, can be seen and deleted on its page, and never allow or confirm anything. The night job writes them from calls that include a failure, a second model with no tools checks them (a help, not a guarantee), and they are shown only with a result of that connector.
- **An address the assistant picks** (a public service the owner named without one) is allowed and shown to check; for a home service it asks.

## Alternatives
- **Code for every integration, through git** (the old rule). Safest, but a person without git cannot add anything, and every instance carries the arr code whether it wants it or not.
- **Let the assistant write tools or scripts that run.** Most flexible, but one injected instruction becomes code execution on the NAS. Rejected outright.
- **Third-party MCP servers as the main way** (ADR 0010). Each server is code we did not review, often holding keys, and their approval models rely on the model or on a client setting (research D14). Kept only as tier 3, later, wrapped.
- **Skills only, no manifests.** Skills are text and cannot hold a host binding or a validation lookup; the model would build requests freely.

## Consequences
- A connector can only do what an HTTP call to its named hosts can do, and every write still needs a confirmation the model cannot give.
- The generic executor is now a security boundary: host binding, redirect refusal and address checks get their own tests (LAN pivot, metadata address, redirect to another host, a DNS answer that changes between check and connect).
- Non-HTTP protocols (IMAP) and non-JSON responses (CalDAV answers in XML) do not fit the executor as described. Each needs a reviewed tier 0 adapter or stays out.
- A price watch is not a connector. It is a use of scheduled tasks, a generic core feature (design, S14): run a web task or a connector read on a schedule, notify the owner when a condition is met, with caps on the number of jobs and on frequency. Any connector or web task can be scheduled. Results go only to the owner (ADR 0004), and a scheduled task never starts a write without the normal confirmation.
- Generated connectors read untrusted documentation. When they are built, ADR 0004 needs a note: the draft is untrusted data, checked by code and approved by the owner on the Dashboard, and it never runs code.
- OAuth providers are hard for a self-hosted assistant (research D16). Services with API keys or app passwords come first.
- The core holds more secrets until the credential-injecting proxy exists. Listed in the threat model.

## Amendment 2026-12-19 (fourth draft)
- ~~The Sonarr and Radarr connector is connector 1; it ships in the image but anyone may skip it.~~ Superseded by ADR 0014: it is an ordinary tier 1 catalogue connector, no longer in the image, and stays the CI reference connector. Tier 0 now means reviewed code and manifests shipped with the app, such as the host-control connectors (ADR 0015).
- The manifest language gains lookups with names, parameter rules into lookups, confirmation templates over lookup fields, a fixed filter set and marked fixed destructive parameters (ADR 0014).
- The "Never" rule stands. What happens for services that do not fit declarative connectors is in ADR 0017.
- The staging text above is still true for order of work, except that the arr connector is no longer needed before the engine: the engine is built against a small non-media test connector.

## Sources
docs/research.md, D15, D16, D21 and D26. Threat model in docs/design.md.
