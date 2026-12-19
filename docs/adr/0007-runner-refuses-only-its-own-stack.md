# 0007. The runner refuses only its own stack; no allowlist of other stacks

Status: accepted, 2026-12-18. Supersedes the allowlist part of ADR 0005. Amended 2026-12-19 (fourth draft) by ADR 0015.

## Context
ADR 0005 limited stack operations to an allowlist from config, with the assistant's own stack, Dockge, Vaultwarden and Tailscale left off. The owner decided they may restart or update any stack or container they name, except the assistant's own. The project may also be reused by others whose stacks have other names, so a fixed list does not travel.

## Decision
The runner accepts any stack folder that exists in the stacks folder from config and any container Docker reports. It refuses two things: its own stack, found at start from its own container's `com.docker.compose.project` label, and any name not found at the time of the call. Restarting or updating Tailscale or Dockge is allowed, but the model adds a labelled impact note to the confirmation when it judges the effect to be large; there is no hardcoded list. The rest of ADR 0005 stands: the runner alone holds the Docker socket, offers a fixed list of operations, and never changes compose files.

## Alternatives
- **Keep the allowlist.** Safer against a compromised core, but the owner would edit config for every new stack, and it does not match how the owner wants to use it.
- **Own stack by a name in config.** Works, but breaks silently if a reuser names the stack differently. The compose label is set by Compose on every container of a project, so detection needs no setting.
- **Refuse Tailscale and Dockge outright.** The owner wants to be able to restart them; an impact note written by the model keeps the choice with the owner.

## Consequences
- A compromised core or a leaked runner secret can now restart or update every stack except the assistant's own, including the owner's remote access. This is accepted and listed in the threat model.
- The runner tests cover: own stack refused, unknown names refused, path tricks refused, any other existing stack accepted.
- Open question 3 of the first draft (which stacks) is closed.

## Amendment 2026-12-19 (fourth draft)
- "The runner" now means the Docker host-control connector (ADR 0005, 0015). The refuse-own-stack rule applies to every host-control connector: it refuses to restart or update the stack, service or unit that runs the assistant itself, detected without a setting where the platform allows (the Compose label on Docker; the other platforms are decided when their connector is written).
- The updater in the tray helper (ADR 0012) is the one path that may restart the assistant, and it sits outside the agent's reach.

## Sources
docs/research.md, D4 and D13.
