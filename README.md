# nas-assistant

A reusable, platform-neutral harness for a personal assistant. You talk to it, first on a browser Talk page and later through speakers and microphones you connect, to look things up, browse the web, and manage the services you add. Everything it can do beyond answering comes as a pack you choose: Docker host control on a NAS, Sonarr and Radarr, Home Assistant, for example. The core knows nothing about media or Docker. It can also watch things on a schedule and tell you when a condition is met. Anything that changes something asks first, so you know a change is coming and mean it: a "yes" for small, reversible things, a short phrase such as "delete it" for things that are hard to undo, a tap on a private web panel for new packs and keys. It remembers what you tell it about yourself. Telegram text is used while developing and testing.

Status: slice S0, a skeleton. It has the project setup, checks, config loader and a container that starts and reports healthy, but no features yet. Next are the S1 spikes (memory use on a NAS, a Mac and a Raspberry Pi, Claude sign-in, the sandbox with a browser, browser push-to-talk accuracy). Start with `docs/design.md` (the roadmap is near the end), then `GLOSSARY.md`, `docs/adr/`, `docs/research.md` and `docs/ideas.md`.

## Who it is for

Anyone who wants this for themselves, on a NAS, a Mac, a Windows PC or a Raspberry Pi, including people who do not use git or a command line. It is built and first tested on a UGREEN NAS. Each copy serves one owner, with your own settings and your own Anthropic credential. Anthropic's terms ask developers building products on the Agent SDK to use API keys and do not allow them to offer claude.ai login, so the panel offers no login. It shows the steps for `claude setup-token` and a field for the token, plus a separate field for a Console API key. A Console API key needs an Anthropic Console account with billing, and it is recommended for other people's copies. You add only the packs you want; nobody needs the arr stack. There is no setup wizard: the assistant asks for things like your delivery area the first time a task needs them, then remembers.

What is promised on every platform: the model can never confirm its own write; every write shows a readback built by code; secrets never reach the model and go only to their bound hosts; web text never reaches write tools, memory or skills; the browser cannot reach your home network where the sandbox works, and web browsing stays off where it does not. On a plain PC less is walled off: a bug or a bad dependency gets your whole user account, any local program can reach the panel on your own machine, and restarting host services needs administrator rights.

## Install (targets, not built yet)

The goal is an install that needs no file editing. Two ways, one codebase (ADR 0015):

- **NAS or Linux server (Docker):** paste one compose template (core, optional Docker host-control pack, browser, proxy, panel, pinned image tags) into Dockge. The claim code appears in the container log.
- **Mac, Windows PC, Raspberry Pi (native):** an app folder with its own Node runtime and the bundled `claude` binary, running as a background service with a menu bar or tray helper that opens the panel and shows status. Order of packaging: Mac, then Linux and Raspberry Pi, Windows last. Docker Desktop is avoided on Mac and Windows.

Then, on every platform:
1. Open the panel (on the same machine at `localhost`, or from a phone through Tailscale) and claim it with the one-time code.
2. Connect Claude (a `claude setup-token` result, or a Console API key), then add packs and their keys.
3. For voice: open the Talk page on a computer or phone. Speakers and microphones come later and are connected on the Devices page.

Updates: on Docker, the assistant says "new version, here is what changed" and you press update in Dockge; natively, the tray helper does it, outside the assistant's reach. The panel has a backup button (facts, skills, pack choices, audit log; secrets handled as ADR 0012 decides). Minimum RAM per platform is published only after measuring; the 1 GB NAS target is optimistic until the S1 spikes.

Until the panel exists, development installs use `config/config.example.json` (explained in `config/README.md`) and one file per secret in a secrets folder.

## Development

Needs Node 22.18 or newer (Node runs the `.ts` files directly, there is no build step) and, for the image, Docker.

```
npm ci
npm run check
```

`npm run check` runs the four checks below. Each one also runs alone.

- `npm test`: Vitest, including a test that proves the import rule below fails on a bad file.
- `npm run lint`: ESLint. Files under `src/tools/` may not import anything under `src/executor/` (ADR 0003).
- `npm run typecheck`: `tsc --noEmit` with strict settings.
- `npm run check:paths`: fails if `src/` or `config/config.example.json` contain host paths such as `/Users/`, `/volume1`, `/volume2` or `/home/`.

Run the skeleton in a container: set `CONFIG_DIR`, `DATA_DIR` and `SECRETS_DIR` to your own folders (see the top of `compose.yaml`), then `docker compose up --build`. CI (`.github/workflows/ci.yml`) runs the checks and builds the image; it does not publish it yet.

## Rules for this repo

Never commit secrets, API keys, tokens, an address or any other personal detail. Those live in the local config, secrets and data folders, which git ignores.
