#!/usr/bin/env bash
# Build + deploy the Mini App pointing at the API URL.
# Usage: scripts/deploy-miniapp.sh [https://xxx.trycloudflare.com]
#        (no argument = read the URL from the running scripts/tunnel.sh)
set -euo pipefail
cd "$(dirname "$0")/../miniapp"

url="${1:-}"
if [ -z "$url" ]; then
  host="$(curl -s -m 3 http://127.0.0.1:20241/quicktunnel | sed -n 's/.*"hostname":"\([^"]*\)".*/\1/p')"
  [ -n "$host" ] || { echo "Không tìm thấy đường hầm. Chạy scripts/tunnel.sh trước (hoặc truyền URL)."; exit 1; }
  url="https://$host"
fi
url="${url%/}"

echo "Kiểm tra $url/api/health ..."
code="$(curl -s -m 15 -o /dev/null -w '%{http_code}' "$url/api/health" || true)"
[ "$code" = "200" ] || { echo "API không trả lời (HTTP $code). Server đã chạy chưa? Đường hầm đúng chưa?"; exit 1; }

echo "VITE_API_URL=$url" > .env.production
echo "OK → .env.production = $url"
npx zmp-cli deploy
