#!/usr/bin/env sh
# Run only on an approved deployment host under a change window. Existing .env/certs must remain local.
set -eu
cd "$(dirname "$0")/.."
case "${DEPLOY_IMAGE:-}" in ghcr.io/*@sha256:*) ;; *) echo 'Immutable GHCR digest required'; exit 2;; esac
[ -f .env ] || { echo 'Install private .env first'; exit 2; }
[ "${DEPLOY_APPROVED:-}" = yes ] || { echo 'Approved change window required'; exit 2; }
: "${DEPLOY_HEALTH_URL:?set approved HTTPS health URL}"
case "$DEPLOY_HEALTH_URL" in https://*) ;; *) exit 2;; esac
# Deployment is intentionally not destructive: no volume deletion. Back up externally before approval.
docker compose -f compose.yaml -f compose.secure.yaml -f compose.release.yaml config --quiet
docker compose -f compose.yaml -f compose.secure.yaml -f compose.release.yaml pull engine
docker compose -f compose.yaml -f compose.secure.yaml -f compose.release.yaml up -d --no-build
docker compose -f compose.yaml -f compose.secure.yaml -f compose.release.yaml ps
# HTTPS health must be tested with the approved trust chain, never disable verification.
i=0
until curl --fail --silent --show-error --max-time 5 "$DEPLOY_HEALTH_URL" >/dev/null; do
 i=$((i+1)); [ "$i" -lt 20 ] || { echo 'Health check failed: stop and follow backup/rollback runbook'; exit 1; }
 sleep 3
done
echo 'Deployment HTTPS health passed'
