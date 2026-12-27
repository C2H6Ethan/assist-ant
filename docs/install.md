# Install AssistAnt with Docker

For a NAS or any computer with Docker and Docker Compose. You need `git` and a Claude account.

## 1. Get the files and make three folders

```sh
git clone https://github.com/C2H6Ethan/assist-ant.git
cd assist-ant
umask 077                                                           # keys and data: readable by you only
mkdir -p local/config local/data local/secrets
echo '{ "timeZone": "Europe/Zurich" }' > local/config/config.json   # your time zone
touch local/secrets/telegram_token                                  # empty: no Telegram
cat > .env <<EOF
CONFIG_DIR=./local/config
DATA_DIR=./local/data
SECRETS_DIR=./local/secrets
APP_UID=$(id -u)
APP_GID=$(id -g)
EOF
```

## 2. Start it

```sh
docker compose up -d --build
```

Open `http://localhost:8787` on the same computer and create your login. Do this right away: until you do, anyone who can reach the page can. Then connect Claude on the Claude page, which walks you through it, and type to it on the Talk page.

## 3. Open it from your other devices

The page is only reachable from the computer itself. To use it from your phone or laptop, run Tailscale on that computer:

```sh
tailscale serve --bg 8787
```

Add the name Tailscale shows to `local/config/config.json`, then `docker compose restart core`:

```json
{ "timeZone": "Europe/Zurich", "dashboard": { "allowedHosts": ["mynas.example.ts.net"], "ownerTailscaleLogin": "you@example.com" } }
```

Do not open the port on your network or the internet.

## Telegram (optional)

Put the bot token in `local/secrets/telegram_token`, add `"ownerTelegramId"` (your numeric ID) to the config, and restart.

## Web search

Built in: `docker compose up -d` also starts a browser and its filter (up to about 1.5 GB of memory while it browses, measured on an Intel/AMD NAS; not yet tried on ARM such as a Raspberry Pi). The Dashboard shows whether its safety test passed and turns it off. Run the full test after updating Docker or changing networks:

```sh
docker compose --profile selftest run --rm selftest     # must end with ALL PASS
```

## Talking to it (optional)

Start the speech part with `docker compose --profile voice up -d` (or put `voice` in `COMPOSE_PROFILES`). It turns your voice into text on your own computer, with no internet, and needs about 250 MB of memory. A second part, the voice (Piper with a public-domain voice, about 120 MB on disk), reads answers aloud; without it the browser's own voice is used. Then the Talk page gets a "Hold to talk" button.

Browsers only allow the microphone on a secure address: `http://localhost:8787` on the computer that runs AssistAnt, or the https:// address from step 3 on other devices. On any other address the Talk page says so and shows these two ways.

## Docker control (optional)

Lets AssistAnt restart and update your stacks. The extra helper holds the Docker socket, which is full control of the computer.

```sh
sh scripts/docker-control.sh /path/to/your/stacks
```

Then, on the Connectors page, add Docker. There is nothing to type. Set up Docker control by hand before this script existed? Run it once, so updates keep rebuilding the helper.

## Everyday

| To | Do |
|---|---|
| Update | `git pull && docker compose up -d --build` |
| See what is wrong | `docker compose logs core` |
| Back up | The Backup page, or `docker compose exec core node src/cli/backup.ts create` |
| Reset the password | `docker compose exec core node src/cli/reset-login.ts`, then open the page and create a new login |

Backups hold notes, skills and watches, not your keys or login.
