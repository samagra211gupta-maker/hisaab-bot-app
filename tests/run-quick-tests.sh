#!/bin/zsh
# Quick tests, no Gemini, a few seconds: messages in all languages, number words, due dates.
cd "$(dirname "$0")/.." || exit 1
exec deno test --allow-env --allow-read tests/messages_test.ts tests/numbers_test.ts tests/dates_test.ts tests/gemini_errors_test.ts "$@"
