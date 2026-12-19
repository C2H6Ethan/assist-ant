# 0017. Services that do not fit declarative connectors: reviewed core code now, adapters with code later

Status: decision for now, owner's answer 2026-12-19 (fourth draft). Amends ADR 0011 ("Never: executable code written by the assistant") by naming what happens when a service does not fit.

## Context
Declarative connectors (ADR 0011, 0014) cover HTTP and JSON. IMAP is not HTTP, and CalDAV answers in XML. Other services will have odd auth or paging. The owner asked whether a connector may carry code, and decided to defer that.

## Decision
- **Protocol bridges** (IMAP, CalDAV XML to JSON) are **reviewed tier 0 code in the core**, added only when a real connector needs one.
- **Adapters with code** (a connector that carries a small script) are **not built now**. They are decided only when a real connector needs one. If they come, the first candidate is a QuickJS WebAssembly sandbox through `quickjs-emscripten`, which its README says has "not been audited".
- **The assistant never writes code that runs.** `save_draft` stays as the only way it suggests code, for a developer to review.

## Ranked alternatives for later
1. **QuickJS in WebAssembly** (`quickjs-emscripten`): no host functions by default, memory and CPU limits exist. README: "makes every effort to be secure, but has not been audited"; pre-1.0 with occasional breaking changes; last update date in the roadmap section is 2022-03-18, so check its maintenance first.
2. **Extism** (WebAssembly plug-in system). Not opened for this draft; unverified.
3. **One container per adapter**, on its own network. Strong, but costs RAM and does not exist on a plain PC without Docker.
4. **`isolated-vm`**: reported to be in maintenance mode (unverified).
5. **Node or Deno permission flags**: not a security boundary (the Node docs say so for the permission model; not re-opened here, unverified).

## Consequences
- Every protocol bridge adds reviewed code to the fixed core and goes into the threat model.
- A catalogue connector for a non-HTTP service waits until its bridge exists.

## Sources
docs/research.md, D26.
