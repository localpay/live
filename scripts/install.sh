#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
docker info >/dev/null
if [ ! -f .env ]; then node scripts/init.mjs; fi
docker compose up -d --build
printf 'Open http://127.0.0.1:8080 and use your private .env credentials.\n'
