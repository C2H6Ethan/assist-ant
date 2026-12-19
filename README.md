# AssistAnt

A small, tireless assistant you talk to or type to. It looks things up, watches things for you, and uses the apps you already run (a media library, a smart home, web pages) through **connectors** you turn on. Anything that changes something is read back to you first, and nothing happens until you say yes.

It runs on your own machine: a NAS, a Mac, a PC or a Raspberry Pi. You bring your own Claude account. Nothing is sent anywhere you did not set up.

## What it does

- **Answers and fetches.** "Which shows are downloading?" "Is the coffee machine on?"
- **Changes things, with your OK.** It says what it will do ("I will delete Severance, 61 GB. Say 'delete it'.") and waits. Small changes need a "yes", hard-to-undo ones a short phrase.
- **Remembers you.** Say your delivery area once and it keeps it. It never saves anything you did not say, and "undo that" takes the last thing back.
- **Learns skills.** Notes on how it did a task, so it does not work it out again.
- **Watches.** "Tell me when the price drops below 50." It checks on a schedule and tells you.
- **Connectors.** A connector is a small description of an app's web address, what can be read and what can be changed. Some come with AssistAnt, you can add your own, and each one is switched on in the Dashboard.

## How it stays safe

- The assistant can never confirm its own changes. Only you can, by voice, by typing "yes", or on the Dashboard.
- Passwords and keys never reach the AI. They are stored on your machine and sent only to the app they belong to.
- Text from the web or from an app cannot make the assistant save memories or skills.
- Changes to what the assistant may do (turning on a connector, restoring a backup, updating) need a click on the Dashboard, not a spoken word.

## Dashboard

A web page for setup: log in, connect Claude, turn on connectors, choose rooms and audio, back up. Mockups are in `docs/mockups/index.html`; the design rules are in `docs/mockups/DESIGN-BRIEF.md`.

## Status

Built and tested: the Telegram channel used for development, connectors (including Sonarr, Radarr and Home Assistant examples), confirmations, memory, skills, nightly reflection and weekly digest, watches, backup and restore, usage. Not built yet: the Dashboard, voice, web browsing tasks, installers for Mac, Windows and Raspberry Pi. See `docs/status.md`.

Start with `docs/design.md`, then `GLOSSARY.md`, `docs/adr/`, `docs/research.md`, `docs/ideas.md`. Decisions waiting for the owner are in `docs/open-decisions.md`; `docs/review/index.html` is a sheet to answer them in one place. Some documents still say "pack" for what users now see as "connector".

## Development

Needs Node 22.18 or newer (Node runs the `.ts` files directly, there is no build step) and, for the image, Docker.

```
npm ci
npm run check
```

`npm run check` runs four checks. Each also runs alone.

- `npm test`: Vitest.
- `npm run lint`: ESLint, including the rule that tool code may never import the executor (ADR 0003).
- `npm run typecheck`: `tsc --noEmit`, strict.
- `npm run check:paths`: fails if `src/` or `config/config.example.json` contain host paths such as `/Users/` or `/volume1`.

Backup and restore: `node src/cli/backup.ts create` and `restore <file>` (stop the assistant first when restoring).

Run in a container: set `CONFIG_DIR`, `DATA_DIR` and `SECRETS_DIR` (top of `compose.yaml`), then `docker compose up --build`. CI runs the checks and builds the images.

## Rules for this repo

Never commit secrets, API keys, tokens, an address or any other personal detail. Those live in the local config, secrets and data folders, which git ignores.
