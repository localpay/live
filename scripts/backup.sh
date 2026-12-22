#!/usr/bin/env sh
# Stop broadcast and engine before copying to avoid incomplete recordings.
set -eu
cd "$(dirname "$0")/.."
[ "$#" -eq 1 ] || { echo 'Usage: scripts/backup.sh /absolute/path/backup.tar.gz'; exit 2; }
case "$1" in /*.tar.gz) ;; *) echo 'Provide an absolute .tar.gz destination'; exit 2;; esac
[ ! -e "$1" ] || { echo 'Destination exists; refusing overwrite'; exit 2; }
docker compose stop engine mediamtx
umask 077
docker compose run --rm --no-deps -T engine tar -czf - -C /data recordings audit.jsonl > "$1"
echo 'Backup created. Services stopped; use docker compose up -d to restart.'
