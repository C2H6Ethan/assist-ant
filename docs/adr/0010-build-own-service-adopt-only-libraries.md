# 0010. Keep our own service; adopt libraries and isolated containers, not third-party agents or MCP servers

Status: accepted, 2026-12-18. Extends ADR 0001. Amended 2026-12-18 (third draft) by ADR 0011.

## Context
Several open projects already do parts of this: personal agents (Hermes Agent, NanoClaw, OpenClaw), Sonarr and Radarr MCP servers (arr-mcp, mcp-arr) and homelab Docker MCP servers. The owner asked whether something like this already exists and whether we need to write the Sonarr, Radarr and Docker tools ourselves.

## Decision
Keep our own small service on the Agent SDK. Adopt only libraries and isolated containers: the Agent SDK, grammY, Playwright MCP (own container, no LAN) and smokescreen. No third-party Sonarr, Radarr or Docker MCP server gets our API keys or the Docker socket. If one is ever used, it is pinned by version and image digest, read only, on its own network, and every write still goes through our executor after a "yes".

## Alternatives
- **arr-mcp.** A two-call handshake with a signed, single-use token, but its own security page says it "does not stop a determined model, which holds the token and can simply call twice".
- **mcp-arr.** Confirms some actions with a `confirmed=true` parameter, which the model sets itself.
- **homelab-infra-mcp.** Asks the MCP client for approval, which is good, but it reaches Docker through the socket and offers remove and prune; per-module settings can turn the prompts off.
- **Hermes Agent.** Its SECURITY.md says the approval gate "catches cooperative-mode mistakes, not adversarial output" and that the operating system is the only boundary. Three high-severity advisories were published in November and December 2026.
- **NanoClaw.** Wants about 4 GB of RAM and starts a container per session, too much for this NAS. A critical advisory was published in November 2026. Its rule that every failure path denies and none approves on error is worth copying as an idea; our state machine already works that way.

## Consequences
- We write and test the Sonarr, Radarr and Docker tools ourselves. The generic read tool (ADR 0008) keeps that code small.
- Confirmation stays a property of our code (ADR 0003), not of a server we do not control.
- We watch these projects for ideas, not for code.

## Amendment 2026-12-18 (third draft)
- The Sonarr and Radarr tools become the first built-in connector (ADR 0011). We still write and review its manifest; no third-party arr server is used.
- ~~If one is ever used, it is pinned by version and image digest, read only, on its own network, and every write still goes through our executor after a "yes".~~ Made concrete as trust tier 3, a later milestone: an external MCP server only if listed in our catalogue, pinned by image digest, on its own network behind the egress proxy, memory-capped, started on demand, its tools classified as read or write by the catalogue, writes wrapped as proposals. It never gets the Docker socket or another connector's secrets.

## Sources
docs/research.md, D14 and D15.
