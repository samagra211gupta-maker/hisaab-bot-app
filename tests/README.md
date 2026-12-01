# Automated bot tests

These tests run the bot's real conversation logic, with real Gemini calls, against scripted chats: typed messages and button taps.
- WhatsApp replies are captured instead of sent.
- The database is a fresh in-memory copy for each scenario, so no test data reaches Supabase.
- Network access is limited to Gemini.

## One-time setup: store the Gemini key locally

Run this in your own Terminal window. The paste is hidden, and the key goes into `.env`. `.env` is git-ignored (never committed) and readable only by you.

```
cd ~/Documents/printguru-bot && read -s "V?Paste Gemini key: " && printf 'GEMINI_API_KEY=%s\n' "$V" > .env && chmod 600 .env; unset V; echo; git check-ignore -q .env && echo ".env stored and git-ignored"

Tests use ONLY the FREE-tier key (never the paid one). Add it to .env (appends; nothing is shown):

cd ~/Documents/printguru-bot && read -s "V?Paste the FREE Gemini key: " && printf 'GEMINI_API_KEY_FREE=%s\n' "$V" >> .env && chmod 600 .env; unset V; echo; grep -q '^GEMINI_API_KEY_FREE=' .env && echo "free key stored"
```

## Run

```
./tests/run-bot-tests.sh              # summary table
./tests/run-bot-tests.sh --verbose    # also shows every message and reply
./tests/run-bot-tests.sh mug          # only scenarios whose name contains "mug"
```

- **Time:** a full run takes about 3–4 minutes, because Gemini calls are spaced about 4.5 s apart to stay inside the free tier's per-minute limit.
- **Cost:** about 25 Gemini calls per run, which is free on the pilot key.

## Rule

Every bug found on the phone gets a scenario here, so it can't quietly come back.
