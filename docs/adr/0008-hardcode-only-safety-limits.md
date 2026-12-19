# 0008. Code holds only safety limits; the model resolves wording against live data

Status: accepted, 2026-12-18. Amended 2026-12-18 (third draft) by ADR 0011: write kinds and read operations now come from connectors.

## Context
The first draft filled add defaults (quality profile, root folder) from config, matched stack names through the model without saying what code may assume, and asked the owner to pick defaults up front. The owner wants the assistant to work things out: "download this in 720p" should lead the model to read the quality profiles and pick the matching one, not to look up a table. Others may reuse the project with different profile and stack names.

## Decision
Code fixes only the safety limits: the owner filter, the confirmation state machine, the executor, confirmation rendering, which write kinds exist, validation of every proposal field against live data, the read allowlist and redaction, the runner verbs, the tools per profile (`tools: []`, the deny hook), evidence tools, where skill files may be written, warning targets, budgets, size caps and secrets handling. Code does not interpret the owner's wording: there are no alias tables, keyword rules or default profiles in code or config. Reads are hybrid: one generic `arr_get(app, path, query)` per service, limited to an explicit allowlist of GET paths from the official OpenAPI files, with a denylist of secret paths and redaction of secret and free-text fields; Docker reads stay as fixed runner verbs. Writes stay as typed propose tools with confirmations rendered by code. The model reads what it needs (for example `/api/v3/qualityprofile`) and chooses every proposal parameter. Code checks each one against live data at proposal time and returns the valid choices when a check fails. When nothing fits or the request is unclear, the model asks the owner; it never guesses a write.

## Alternatives
- **Defaults and aliases in config.** Predictable, but every new profile or stack means a config change, and it breaks for reusers.
- **One typed read tool per operation** (first draft of this revision). Safe, but every new question needs code. The generic tool with an allowlist gives the same safety with far fewer tools.
- **All GET paths open.** Simple, but Sonarr's `GET /api/v3/config/host` returns the API key and passwords.
- **Let the model call write endpoints with free parameters.** Flexible, but unchecked parameters could reach the APIs; validation against live data keeps the flexibility and the safety.

## Consequences
- More read calls per request (two or three for an add). Each is small and fast on the LAN.
- The model can still pick a wrong but valid profile. The confirmation names the profile and folder, and the owner must say "yes".
- Remembered preferences (owner facts, ADR 0009) replace config defaults: "I usually want 1080p" is kept from the owner's own words.
- The owner may widen the read allowlist by one path per day through a normal proposal and "yes"; code checks the path against the OpenAPI file and the denylist. New write powers come only as reviewed code through git.
- Open question 1 of the first draft (quality profile and root folder) is closed.

## Amendment 2026-12-18 (third draft)
- ~~Code fixes ... which write kinds exist~~ and ~~New write powers come only as reviewed code through git.~~ Superseded by ADR 0011: write operations come from installed connectors. Code still fixes how every write works: validation lookups against live data, the confirmation renderer, the approval tier floor, the executor and the egress rules. A connector is installed, and each write operation enabled, only by the owner on the Dashboard (approval tier 3).
- ~~One generic `arr_get(app, path, query)` per service~~ Superseded: the Sonarr and Radarr reads become read operations of the built-in arr connector, one per allowlisted GET path, each with the response fields to keep. The model calls them through the generic connector read tool. The denylist and secret redaction stay in the connector engine. The overview text becomes a field declared untrusted.
- ~~Typed propose tools~~ Superseded: they become write operations of the arr connector, validated against live data by the lookups the manifest declares. The parameters, defaults and checks stay as described (`deleteFiles` is always sent explicitly).
- Widening reads is approval tier 3 (Dashboard only), at most one path a day.
- The principle stands: code holds safety limits, the model resolves wording against live data.

## Sources
docs/research.md, D12 and D15. Design: "The safety line" in docs/design.md.
