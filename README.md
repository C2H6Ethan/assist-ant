# nas-assistant

A personal assistant for one person's NAS. Ask it by Telegram text (later also by voice) to look things up, browse the web, and manage Sonarr, Radarr and Docker stacks. Anything that changes the NAS asks for a "yes" first. It remembers what you tell it about yourself and learns how your NAS is set up.

Status: slice S0, a skeleton. It has the project setup, checks, config loader and a container that starts and reports healthy, but no features yet: no Telegram, no agent, no Sonarr, Radarr or Docker tools. Start with `docs/design.md`, then `GLOSSARY.md`, `docs/adr/`, `docs/research.md` and `docs/ideas.md`.

## Who it is for

Anyone with a Docker host who wants this for themselves (it is built on a UGREEN NAS). Each copy you run serves one owner, with your own settings and your own Anthropic credential: a Claude subscription token or an API key. Anthropic's terms ask developers building products on the Agent SDK to use API keys; running your own copy for yourself with your own subscription is how this project is meant to be used. If in doubt, use an API key. There is no setup wizard: the assistant asks for things like your delivery area the first time a task needs them, then remembers.

## Install (planned, once version 1 exists)

Not possible yet. The plan, which may change: you need Docker with Compose, Sonarr and Radarr with API keys, a Telegram bot token from BotFather, your Telegram user ID, and either `claude setup-token` output or an Anthropic API key. You copy `config/config.example.json` to `config.json` and fill it in (every key is explained in `config/README.md`), put each secret in its own file in a secrets folder, and start the compose stack. Back up the data folder: it will hold your owner facts, learned skills and the audit log.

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
