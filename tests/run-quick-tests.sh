#!/bin/zsh
# Quick tests, no Gemini, a few seconds: messages in all languages, number words, due dates.
# (Gemini is faked in these tests, so a stand-in key is used; the real key is never read here.)
cd "$(dirname "$0")/.." || exit 1
GEMINI_API_KEY=test-only-not-a-real-key deno test --allow-env --allow-read --import-map=tests/import_map.json tests/messages_test.ts tests/numbers_test.ts tests/dates_test.ts tests/gemini_errors_test.ts tests/spoken_test.ts tests/payment_rule_test.ts tests/save_previous_test.ts tests/tenant_test.ts tests/dashboard_test.ts tests/reminders_test.ts tests/insights_test.ts tests/units_test.ts tests/signup_test.ts tests/realuse_test.ts tests/demo_test.ts tests/reset_test.ts tests/gemini_keys_test.ts tests/bill_test.ts tests/regressions_test.ts tests/gst_view_test.ts "$@" || exit 1

# Stage 4 database functions on a throwaway Postgres (needs -A for the in-memory database)
deno test -A tests/sql_functions_test.ts
