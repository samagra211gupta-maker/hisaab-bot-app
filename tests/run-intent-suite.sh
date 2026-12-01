#!/bin/zsh
# The intent sentence set (real Gemini, cheap model only, ~450 calls). Run sparingly.
cd "$(dirname "$0")/.." || exit 1
GEMINI_FREE_ONLY=1 exec deno run --env-file=.env --allow-env --allow-read --allow-net=generativelanguage.googleapis.com tests/intent_suite.ts "$@"
