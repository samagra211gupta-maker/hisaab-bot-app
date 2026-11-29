#!/bin/sh
# Republish the sign-up site after editing config.js / index.html
cd "$(dirname "$0")" && npx netlify-cli@latest deploy --prod --dir . --site hisaab-signup-58d538
