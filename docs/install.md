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
docker compose up -d --build core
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

## Web tasks (optional)

Add `"web": { "browserUrl": "http://browser:8931/mcp" }` to the config, then:

```sh
docker compose --profile web up -d --build --force-recreate   # recreates core so it reads the new setting
docker compose --profile selftest run --rm selftest     # must end with ALL PASS
```

## Docker control (optional)

Lets AssistAnt restart and update your stacks. The extra service holds the Docker socket, which is full control of the computer. Add to `.env`, put a long random value in `local/secrets/runner_secret`, and start it:

```sh
echo "DOCKER_GID=$(stat -c %g /var/run/docker.sock)" >> .env   # Linux; on a Mac: echo DOCKER_GID=0 >> .env
echo "STACKS_DIR=/path/to/your/stacks" >> .env
openssl rand -hex 32 > local/secrets/runner_secret
docker compose --profile docker-host up -d --build
```

Then, on the Connectors page, add Docker: address `http://172.28.0.2:8080`, key = the content of `local/secrets/runner_secret`. Approve it on Needs your OK.

## Everyday

| To | Do |
|---|---|
| Update | `git pull && docker compose up -d --build core`; with web tasks or Docker control add their `--profile` flags and leave out `core` |
| See what is wrong | `docker compose logs core` |
| Back up | The Backup page, or `docker compose exec core node src/cli/backup.ts create` |
| Reset the password | `docker compose exec core node src/cli/reset-login.ts`, then open the page and create a new login |

Backups hold notes, skills and watches, not your keys or login.
