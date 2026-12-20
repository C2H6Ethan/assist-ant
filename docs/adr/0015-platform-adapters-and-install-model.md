# 0015. Platform adapters and two install paths

Status: accepted by the owner, 2026-12-19 (fourth draft). Amends ADR 0005 and ADR 0007 (the runner becomes the Docker host-control connector) and ADR 0006 (isolation through Docker or srt).

## Context
The harness (ADR 0014) must run for people with a NAS, a Mac, a Windows PC or a Raspberry Pi, and the owner wants installs that need no file editing. Docker is the right fit on a NAS and wrong on a Mac or Windows PC: Docker Desktop's VM takes 50% of the host's memory by default and does not start at sign-in by default (research D22).

## Decision
**One codebase, two ways to install.**
- **NAS or Linux server:** the Docker Compose template, installed through Dockge or plain compose. Unchanged from the third draft, apart from the stack content (ADR 0014).
- **Mac, Windows PC and Raspberry Pi:** a **native install**. One app folder carries its own pinned Node runtime and the Agent SDK's bundled `claude` binary. It is not a single executable: Node's single-executable feature is Stability 1.1 (active development), and the Agent SDK docs say the SDK cannot resolve its bundled binary inside a `bun build --compile` file and needs a workaround that extracts the binary to a real path. Whether the same holds for a Node single executable was not tested; either way the binary must sit on a real path (research D22). The app runs as a background service (launchd on macOS, a per-user service on Windows, systemd on Linux and Raspberry Pi OS) with a small menu bar or tray helper that opens the Dashboard and shows status. Updates start from the tray helper and run outside the agent's reach (ADR 0012).

**The platform adapter** is the seam that hides the difference. It provides:
- **Service manager:** start, stop and restart the core's own services.
- **Secret backend:** macOS Keychain, Windows Credential Manager, and a file with mode 0600 on Linux (unverified: the Linux file is weaker than a keyring; the adapter APIs for the other two were not opened). In Docker, Compose secrets stay.
- **Sandbox backend:** Docker where it is present; otherwise Anthropic's sandbox-runtime (`srt`); if neither works, web tasks are OFF and the Dashboard says why. Details in ADR 0006.

**Host control** (restart or update services on the host) leaves the core. It becomes a **platform-specific tier 0 connector with reviewed code**. It is off until the owner turns it on in the Dashboard, uses the same approval tiers, and keeps the refuse-own-stack rule of ADR 0007. Order: the Docker connector first (the old runner, with its separate container, socket holder and fixed verbs), then systemd; launchctl, brew services and Windows services only when someone needs them.

**The honest minimum on every platform.** These hold wherever the assistant runs:
1. The model can never confirm its own write.
2. Every write shows a confirmation built by code.
3. Secrets never reach the model and go only to their bound hosts.
4. Web text never reaches write tools, memory or skills.
5. The browser cannot reach the home network where the sandbox works, and web browsing stays off where it does not.

**What weakens on a plain PC.** With no container around the core: a bug or a compromised dependency gets the user's whole account (files, other programs' data, the keychain items that the account may read); any local program can reach the loopback Dashboard (the setup login in ADR 0012 limits who becomes owner, not who can send requests); host service restarts need administrator rights. The Dashboard says this once, in plain words, at install.

**Updates.** Never silent; the owner presses the button on the Dashboard (research D27). Docker: an `updater` container in its own stack holds the socket for the assistant's own stack only (the Docker host-control connector refuses it, ADR 0007). It pulls the images pinned by digest in a signed release manifest, backs up the data volume, recreates the stack, and goes back to the previous digests if the health check fails. Native: the tray helper downloads, checks the signature, swaps the app folder and keeps the old one for rollback. After a data migration, rollback means restoring the backup.

## Alternatives
- **Docker Desktop on Mac and Windows.** Works, but the memory default, the VM start-up and the need for a user to install Docker first are against "easy for a non-technical person".
- **A single compiled executable.** One file, but see the context: Stability 1.1, and the SDK binary lookup.
- **Electron app.** Gives a tray and an updater, but adds a large runtime with its own update stream. Not compared in depth.
- **Run in a Linux VM we manage.** Strong isolation, heavy, and again a RAM cost on a small PC.

## Consequences
- ADR 0005 and ADR 0007 stand for the Docker host-control connector. The core no longer holds the Docker socket and has no runner of its own.
- ADR 0006 now has a start-up self-test; its result is shown on the Dashboard.
- Packaging order for the "Ready for others" milestone: Mac first, then a Linux or Raspberry Pi script, Windows last.
- Per-platform minimum RAM is published only after measuring. The ~~1 GB~~ NAS target (1.5 GB since 2026-12-20, ADR 0006) stays, but it is optimistic until S1 measures: the Agent SDK hosting page calls 1 GiB RAM per agent a reasonable starting point for a freshly started instance.
- A non-technical person needs an Anthropic Console account with billing for the API key (ADR 0012, research D19). This is a real barrier and the README says so.

## Sources
docs/research.md, D22 and D23.
