# 0005. Docker access only through a small runner with fixed operations

Status: accepted, 2026-12-18. The allowlist of stacks is superseded by ADR 0007; the rest stands. Amended 2026-12-19 (fourth draft) by ADR 0015: the runner is no longer part of the core. It becomes the Docker host-control connector.

## Context
The assistant must restart and update named containers and whole compose stacks, such as the media stack. Access to the Docker socket is root on the NAS. Updating a stack needs `docker compose pull` and `up -d`, which in Docker API terms means creating and removing containers.

## Decision
A separate runner container holds the Docker socket and exposes only: list containers, list stacks, restart or update one container, restart or update one stack. It runs `docker compose` in allowlisted folders under `/volume1/docker/dockge/stacks/`. It is reachable only from the core over an internal network, with a shared secret. The assistant's own stack is not on the allowlist. (Superseded by ADR 0007: no allowlist; the runner refuses only its own stack and names it cannot find, and the stacks folder comes from config.)

## Alternatives
- **Docker socket proxy (Tecnativa or wollomatic).** Good for read access and named restarts, but allowing container create, which `compose up` needs, allows creating a privileged container. That is root again.
- **Dockge's interface.** Undocumented socket.io, needs the Dockge login.
- **Watchtower.** Archived in December 2025.

## Consequences
- We write and test one more small service. Its interface is the security boundary, so it gets its own tests for name validation and allowlists.
- Even a fully compromised core can only restart or update allowlisted stacks. (Since ADR 0007: any existing stack except the assistant's own.)
- The assistant cannot update itself; the builder does that in Dockge.

## Amendment 2026-12-19 (fourth draft)
- The runner is the **Docker host-control connector**: a platform-specific tier 0 connector with reviewed code, off until the owner turns it on in the Dashboard, same approval tiers, same refuse-own-stack rule (ADR 0007). It is installed only where Docker is the install model (NAS or Linux server). Its design (separate container, fixed verbs, secret, internal network) is unchanged.
- The Docker tools are no longer a core feature (ADR 0014). Hosts without Docker have no such connector; systemd is next, then launchctl, brew services and Windows services on demand (ADR 0015).

## Sources
docs/research.md, D4.
