# Hisaab Bot: submission links (1 Dec 2026)

## 1. Live links

| What | Link |
|---|---|
| Website | https://hisaab-bot.netlify.app |
| Try the bot (web chat, same bot logic, Demo Shop) | https://hisaab-bot.netlify.app/try/ |
| Dashboard demo (read-only, Demo Shop) | https://printguru-dashboard-f5633d.netlify.app/#demo |
| Dashboard demo login (if asked) | username `demo` · password `demo123` (or just tap **▶ Try demo**) |
| Owner dashboard (real businesses: login link from the bot) | https://printguru-dashboard-f5633d.netlify.app |
| Sign up a business | https://hisaab-signup-58d538.netlify.app |
| GitHub: bot code (public, all 19 branches) | https://github.com/samagra211gupta-maker/hisaab-bot-app |
| GitHub: website (public) | https://github.com/samagra211gupta-maker/hisaab-bot |

## 2. "Try it" block for the slide

```
Try Hisaab Bot: no WhatsApp needed
▶ Chat with the bot:   hisaab-bot.netlify.app/try
📊 Dashboard demo:     printguru-dashboard-f5633d.netlify.app/#demo
                       (login if asked: demo / demo123)
💻 Code:               github.com/samagra211gupta-maker/hisaab-bot-app
Demo Shop = a fictional shop, refreshed every night.
This is a demo. The real product is ready to go live: to set it up on your WhatsApp,
contact 📞 9565966650 (WhatsApp: wa.me/919565966650).
```

## 3. Reviewer instructions (2 minutes)

1. Open **hisaab-bot.netlify.app/try** and tap `10 bottle 2000 poora paid`, then **✅ Save**. The bot confirms and shows the stock left.
2. Tap `Sharma ji ne 500 diye`: it finds Sharma ji's due and shows ₹ before → after. Tap ✅ Save.
3. Tap `kaun kitna dena hai` (who owes what, overdue first) and `aaj ka hisaab` (today's report with profit).
4. Tap `insights` and pick a question, or type your own ("is hafte ka munafa?", "kitne thermos bache").
5. Switch the language (top right) to English or हिंदी and try again.
6. Open the **Dashboard demo**: sales, profit by item and margin, lead sources, overdue dues, low stock. Your sale from step 1 is included.

## 4. Not finished / choices to know about

- **Gemini keys (fixed 1 Dec):** the bot now uses a FREE-tier key first and the PAID key only when the free one is out of quota. The AI works again (checked live). If both are ever out, the Try page shows marked sample replies for the example buttons.
- **Full suite:** the run after the demo work got 126/466 because every check after the credits ran out failed with the credits message. The checks before that passed. Quick tests 80/80 + database 18/18. Last complete full run: 344/344 (earlier on 1 Dec). Re-run `./tests/run-bot-tests.sh` after the top-up.
- **WhatsApp bot NOT redeployed** (the full suite couldn't pass). The live `whatsapp-webhook` is unchanged, so Print Guru behaves exactly as before. The only shared code change (web replies collected instead of sent) is used by the separate `try-bot` function. `try-bot` and `dashboard-api` were deployed: separate functions, quick-tested, with no effect on WhatsApp.
- **Demo Shop** is business 4, marked `is_demo` and kept inactive, so it can never be reached on WhatsApp and gets no scheduled messages. Its people have fake "phones". It's reset nightly at 02:00 IST. Visitors to the web chat are owners of Demo Shop, so they see cost and profit, and all visitors share the same data until the nightly reset.
- **Limits on the web chat:** 40 messages per visitor per day, 80 per network, 600 in total, 200 new visitors, and 700 Demo Shop AI calls per day. Change them in `supabase/functions/try-bot/index.ts` (`LIMITS`).
- **The demo password `demo123` is public on purpose:** it is shown on the login page and opens only the fictional Demo Shop, read-only.
- **Git history** was rewritten on every branch: your father's and Dhruv's numbers became 9000000101 / 9000000102. The old history is kept only in `backups/git-history-before-rewrite-2026-12-01.bundle` (local, never pushed; it still contains the real numbers). Commit hashes changed. People's names (Surya Prakash, Dhruv, Lovely), your commit email, the Supabase project address and your own test voice notes (`tests/audio/founder_note*.ogg`, `prd.ogg`) are in the public repo. No keys, tokens or .env files are.
- **Print Guru's live data wasn't touched:** the duplicate Yash Enterprises bill (#4) and your 1 Dec test entries are still there. They're waiting for your OK to clean up, as reported in the pilot metrics.
- **Not done:** the Netlify ↔ GitHub auto-deploy link for the website (deploys are done from this computer). The website has no link to the GitHub repo; add one if you want reviewers to see the code from the site.
