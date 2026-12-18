# nas-assistant

A personal assistant for one person's NAS. Ask it by Telegram text (later also by voice) to look things up, browse the web, and manage Sonarr, Radarr and Docker stacks. Anything that changes the NAS asks for a "yes" first. It remembers what you tell it about yourself and learns how your NAS is set up.

Status: design phase. No code yet. Start with `docs/design.md`, then `GLOSSARY.md`, `docs/adr/`, `docs/research.md` and `docs/ideas.md`.

## Who it is for

Anyone with a Docker host who wants this for themselves (it is built on a UGREEN NAS). Each copy you run serves one owner, with your own settings and your own Anthropic credential: a Claude subscription token or an API key. Anthropic's terms ask developers building products on the Agent SDK to use API keys; running your own copy for yourself with your own subscription is how this project is meant to be used. If in doubt, use an API key. There is no setup wizard: the assistant asks for things like your delivery area the first time a task needs them, then remembers.

## Install (planned, once version 1 exists)

You need: Docker with Compose, Sonarr and Radarr with API keys, a Telegram bot token from BotFather, your Telegram user ID, and either `claude setup-token` output or an Anthropic API key.

1. Copy the stack folder into your stacks folder (for Dockge, its `stacks` directory).
2. Copy `config.example.yaml` to `config.yaml` and fill in your owner ID, service URLs and paths. Every key is explained in the file. Nothing in the code assumes a path or a name.
3. Put each secret in its own file in the secrets folder, readable by you only: Telegram token, Claude token or API key, Sonarr key, Radarr key, a random runner secret.
4. Start the stack. Send the bot a message. It answers only your Telegram account.
5. Optional: put your own how-to texts in the authored skills folder (see "Skills" in `docs/design.md`).

Back up the data folder: it holds your owner facts, learned skills and the audit log.

## Rules for this repo

Never commit secrets, API keys, tokens, an address or any other personal detail. Those live in the local config, secrets and data folders, which git ignores.
