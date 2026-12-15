#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
config=apps/desktop-gpui/wrangler.local.jsonc
pnpm exec wrangler d1 migrations apply orbit-native --config "$config" --local
# Keep the generated development-only session secret stable over restarts.
dir=apps/desktop-gpui/.wrangler
mkdir -p "$dir"
umask 077
if [[ ! -s "$dir/session" ]]; then openssl rand -hex 32 > "$dir/session"; fi
exec pnpm exec wrangler dev --local --config "$config" --ip 127.0.0.1 --port 8787 --var "SESSION_SECRET:$(cat "$dir/session")"
