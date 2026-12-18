# nas-assistant

A personal assistant for one person's NAS. You talk to it through a speaker at home to look things up, browse the web, and manage your services: Docker stacks come built in, and everything else is added as a pack: Sonarr and Radarr (pack 1, skip it if you do not use them) or Home Assistant, for example. It can also watch things for you on a schedule, such as a price, and tell you when a condition is met. Anything that changes something asks first: a "yes" for small, reversible things, a short phrase such as "delete it" for things that are hard to undo, a tap on a private web panel for new packs and keys. It remembers what you tell it about yourself and learns how your NAS is set up. Telegram text is used while developing and testing.

Status: slice S0, a skeleton. It has the project setup, checks, config loader and a container that starts and reports healthy, but no features yet. Next are the S1 spikes (memory use, Claude sign-in in a container, voice latency). Start with `docs/design.md` (the roadmap is near the end), then `GLOSSARY.md`, `docs/adr/`, `docs/research.md` and `docs/ideas.md`.

## Who it is for

Anyone with a Docker host who wants this for themselves (it is built on a UGREEN NAS), including people who do not use git or a command line. Each copy you run serves one owner, with your own settings and your own Anthropic credential. Anthropic's terms ask developers building products on the Agent SDK to use API keys and do not allow them to offer claude.ai login, so the panel offers no login. It shows the steps for `claude setup-token` and a field for the token, plus a separate field for a Console API key. For other people's copies a Console API key is recommended. You add only the packs you want; nobody needs the arr stack. There is no setup wizard: the assistant asks for things like your delivery area the first time a task needs them, then remembers.

## Install (target, not possible yet)

The goal is an install that needs no file editing:
1. Paste one compose template (core, runner, browser, proxy, panel, with pinned image tags) into Dockge and choose a setup code.
2. Send the setup code to the assistant. The first person to send it becomes the owner.
3. Open the panel through Tailscale. Connect Claude (paste a `claude setup-token` result from a computer with Claude Code, or a Console API key, which is recommended for other people), then add packs and their keys.
4. For voice: Home Assistant with Assist and a speaker. A Telegram bot token is needed only for development.

Updates: the assistant says "new version, here is what changed", and you press update in Dockge. Back up the data folder: it holds your owner facts, learned skills and the audit log.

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
