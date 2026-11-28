#!/bin/zsh
# Publishes the dashboard page (dashboard/index.html) to Netlify's free hosting.
# One-time, by the founder:  npx netlify-cli@latest login   (opens the browser; sign up free)
# Then:                      ./dashboard/publish.sh
# The first run creates the site and prints its address; set it once as the bot's DASHBOARD_URL:
#   supabase secrets set DASHBOARD_URL=https://<the-site>.netlify.app --remote=bblczmjfeocphnmdjtzu --yes
cd "$(dirname "$0")" || exit 1
if [ ! -f .netlify/state.json ]; then
  npx --yes netlify-cli@latest sites:create --name "printguru-dash-$(date +%s | tail -c 5)" --disable-linking >/dev/null 2>&1 || true
  npx --yes netlify-cli@latest link --name "$(npx --yes netlify-cli@latest sites:list --json 2>/dev/null | python3 -c 'import json,sys; s=[x for x in json.load(sys.stdin) if x["name"].startswith("printguru-dash")]; print(s[0]["name"] if s else "")')"
fi
npx --yes netlify-cli@latest deploy --dir . --prod --message "dashboard" 2>&1 | grep -E "Website URL|Deploy is live|error" 
