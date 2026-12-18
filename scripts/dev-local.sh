#!/usr/bin/env bash
# Runs a throwaway local server and the web app against it, with dev
# login on: sign in as any email without a passkey.
#
#   scripts/dev-local.sh             # data in $TMPDIR/nota-dev-server
#   NOTA_DEV_DATA=/path scripts/dev-local.sh
#   rm -rf "${TMPDIR:-/tmp}/nota-dev-server"   # start over
set -euo pipefail

cd "$(dirname "$0")/.."
data="${NOTA_DEV_DATA:-${TMPDIR:-/tmp}/nota-dev-server}"
api_port="${NOTA_DEV_API_PORT:-8080}"
mkdir -p "$data" bin

go build -o bin/nota ./cmd/nota

NOTA_SERVER_DATA="$data" \
  NOTA_SERVER_LOG_FORMAT=text \
  NOTA_SERVER_WEB_ORIGIN="http://localhost:5174,http://127.0.0.1:5174" \
  NOTA_SERVER_RP_ID=localhost \
  NOTA_SERVER_COOKIE_INSECURE=1 \
  NOTA_SERVER_SIGNUP=open \
  NOTA_SERVER_DEV_LOGIN=1 \
  bin/nota serve --addr "127.0.0.1:$api_port" &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT INT TERM

echo "nota dev: server on http://localhost:$api_port (data: $data)"
echo "nota dev: open http://localhost:5174/app/ and sign in under \"Local server\" (no passkey)"
VITE_NOTA_API="http://localhost:$api_port" bun run dev:web
