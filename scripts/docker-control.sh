#!/bin/sh
# Turns on Docker control. Run on the computer that runs AssistAnt:
#   sh scripts/docker-control.sh /path/to/your/stacks
# It makes the helper's password (never shown), adds the settings to .env (the old file is kept as .env.bak) and starts the helper.
set -eu
cd "$(dirname "$0")/.."

fail() { echo "$1" >&2; exit 1; }
[ $# -eq 1 ] || fail "Give the folder that holds your app folders: sh scripts/docker-control.sh /path/to/your/stacks"
[ -d "$1" ] || fail "There is no folder $1"
[ -f .env ] || fail "There is no .env file here. Run this in the AssistAnt folder."
stacks=$(cd "$1" && pwd)

setting() { sed -n "s/^$1=//p" .env | tail -n 1; }
put() {
  grep -v "^$1=" .env > .env.new || true
  echo "$1=$2" >> .env.new
  cat .env.new > .env
  rm .env.new
}

secrets=$(setting SECRETS_DIR)
[ -d "$secrets" ] || fail "SECRETS_DIR in .env is not a folder"
file="$(cd "$secrets" && pwd)/runner_secret"
[ -s "$file" ] || (umask 077 && od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$file")
chmod 600 "$file"
# AssistAnt runs as APP_UID, so it must own the password it reads.
[ "$(id -u)" != 0 ] || chown "$(setting APP_UID)" "$file"

cp .env .env.bak
# On a Mac the socket inside Docker belongs to group 0.
put DOCKER_GID "$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 0)"
put STACKS_DIR "$stacks"
put RUNNER_KEY_FILE "$file"
profiles=$(setting COMPOSE_PROFILES)
case ",$profiles," in
  *,docker-host,*) ;;
  *) put COMPOSE_PROFILES "${profiles:+$profiles,}docker-host" ;;
esac

docker compose up -d --build
echo "Done. Open the Dashboard, then Connectors, Add a connector, Docker."
