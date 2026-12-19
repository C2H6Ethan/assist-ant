# 0014. The project is a platform-neutral harness; Sonarr and Radarr are an ordinary connector

Status: accepted by the owner, 2026-12-19 (fourth draft). Supersedes the design goal line "The Sonarr and Radarr tools are connector 1" and the part of ADR 0011 that says the arr connector "ships in the image".

## Context
The first three drafts were an assistant for one NAS, with the arr stack as connector 1 inside the image. The owner now wants a reusable, customisable harness: a core that handles channels, confirmation, connectors, secrets, memory and the Dashboard, and that runs on a NAS, a Mac, a Windows PC or a Raspberry Pi. Most people have no NAS and no arr stack. The core therefore must know nothing about media or Docker.

## Decision
**The core knows nothing about media or Docker.** Sonarr and Radarr become an ordinary tier 1 catalogue connector. It no longer ships in the image. It stays the CI reference connector, because it is the hardest declarative case we know: lookups, IDs checked against live lists, a destructive flag with an unsafe API default, and untrusted text. If the engine runs it, it runs simpler services. The connector engine itself is built and tested against a small non-media test connector.

**The fixed core** (the assistant can never change it): channels and the owner filter; the agent runner and profiles; the confirmation state machine with tiers and the executor; the confirmation renderer; the connector engine and HTTP executor with egress rules; the secret store; memory and skills with provenance checks; the scheduler; the audit log; the Dashboard. Two seams are plug-in points: the **platform adapter** (ADR 0015) and **audio devices** (ADR 0016).

**What the manifest language needs.** The arr connector shows what a declarative manifest must be able to say. All of it is data checked by code; none of it is code.
- **Lookups whose results get names.** A read operation can be declared as a lookup, and its result is bound to a name, for example `qualityprofiles`.
- **Parameter rules that point into lookups.** For example "`profileId` must be one of `qualityprofiles[].id`". A failed rule returns the valid choices (design, "Connector engine and tools").
- **Confirmation templates that read lookup fields.** For example the profile name for an ID, or the file size of the item to delete.
- **A small fixed filter set**: bytes to GB, name by ID, join, date. No other functions, no expressions, no loops. A new filter is reviewed core code.
- **Fixed, marked destructive query parameters.** A parameter such as `deleteFiles` is written into the manifest as a fixed value or a fixed choice, is explicitly marked destructive, and is always sent. The model cannot leave it out and the API default never applies (research D12). A marked value raises the tier floor (ADR 0011).

## Alternatives
- **Keep the arr connector in the image.** Simple for the first owner, but every other install carries media code and a media-shaped core.
- **Several products** (a NAS assistant and a PC assistant). Two codebases, two sets of safety tests.
- **Let connectors carry code.** Rejected; see ADR 0017 for the escape hatch decision.

## Consequences
- The README, the design goals and the glossary stop describing the product as a NAS assistant. The UGREEN NAS remains the first install and the first test machine.
- The arr contract tests (recorded responses, the denylist) move with the connector into the catalogue repo layout but still run in CI.
- If the manifest language cannot express the arr connector without special cases in the core, the language is wrong and is fixed; the core does not get an arr exception.
- The Docker tools are no longer core. They become the Docker host-control connector (ADR 0015).

## Sources
docs/research.md, D12, D15 and D21.
