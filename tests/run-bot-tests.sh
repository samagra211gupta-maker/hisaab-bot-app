#!/bin/zsh
# Runs the automated bot conversation tests with REAL Gemini calls.
# Needs GEMINI_API_KEY in the git-ignored .env file (see tests/README.md).
# Network access is limited to Gemini only; WhatsApp sends are captured, never sent.
cd "$(dirname "$0")/.." || exit 1
if [ ! -f .env ]; then
  echo "No .env file yet. Store the Gemini key first (see tests/README.md)."
  exit 2
fi
GEMINI_FREE_ONLY=1 exec deno run \
  --env-file=.env \
  --import-map=tests/import_map.json \
  --allow-env --allow-read \
  --allow-net=generativelanguage.googleapis.com \
  tests/bot_scenarios.ts "$@"
