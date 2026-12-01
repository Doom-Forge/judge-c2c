#!/bin/zsh
# Prompts for the SpaceMail SMTP password (hidden), then stores it in .dev.vars
# and as the production wrangler secret SMTP_PASSWORD. The password is never echoed.
set -euo pipefail
cd "${0:A:h}/.."

echo "DOOMFORGE · SpaceMail SMTP setup (technical@180dcvitc.org)"
echo
read -rs "PW?SpaceMail password: "; echo
read -rs "PW2?Confirm password:   "; echo
if [[ -z "$PW" || "$PW" != "$PW2" ]]; then echo "Passwords empty or do not match. Nothing changed."; exit 1; fi

umask 077
tmp=$(mktemp)
grep -v '^SMTP_PASSWORD=' .dev.vars > "$tmp" || true
printf 'SMTP_PASSWORD=%s\n' "$PW" >> "$tmp"
mv "$tmp" .dev.vars && chmod 600 .dev.vars
echo "✓ Saved to .dev.vars"

printf '%s' "$PW" | npx wrangler secret put SMTP_PASSWORD >/dev/null 2>&1 \
  && echo "✓ Saved as production secret SMTP_PASSWORD" \
  || { echo "✗ wrangler secret put failed. Run: npx wrangler secret put SMTP_PASSWORD"; exit 1; }
unset PW PW2

echo
echo "Done. Test it from Super Admin → Settings → SpaceMail SMTP → Send test."
echo "You can close this window."
