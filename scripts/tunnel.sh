#!/usr/bin/env bash
# Temporary public HTTPS URL for the local API (for testing inside Zalo).
# Uses an empty config so ~/.cloudflared/config.yml (other projects' ingress rules) is ignored –
# otherwise every request gets HTTP 404.
set -euo pipefail
PORT="${PORT:-8787}"
cfg="$(mktemp)"
echo "{}" > "$cfg"
echo "Tunnel → http://localhost:$PORT  (Ctrl+C to stop). Then run: scripts/deploy-miniapp.sh"
exec cloudflared tunnel --config "$cfg" --metrics 127.0.0.1:20241 --url "http://localhost:$PORT"
