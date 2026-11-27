#!/bin/zsh
# Makes the test photos (a register page, a Hindi note, a printed bill, no-text photo...).
cd "$(dirname "$0")" || exit 1
PY=/opt/anaconda3/bin/python3
make() { # name style font size angle text
  swift render.swift "/tmp/pg_$1.png" 1100 800 "$3" "$4" "$2" "$6" && $PY phone_look.py "/tmp/pg_$1.png" "$1.jpg" "$5" && rm "/tmp/pg_$1.png" && echo "made $1.jpg"
}
make register_3sales register "Bradley Hand" 40 -2.5 "28/11   10 bottle   Sharma ji   2000   paid\n28/11   5 keychain   250   paid\n28/11   25 white mug   Verma ji   5000   2000 mila, baaki 30 tak"
make hindi_note      register "Kohinoor Devanagari" 44 1.8 "सिंह जी\n3 थर्मस  1200 रुपये\nपूरा पेमेंट"
make bill_printed    bill     "Menlo" 30 -1.2 "PRINT GURU - CASH MEMO        28-11-2026\n--------------------------------------\nCustomer: Gupta Traders\nBottle (printed)   x 10   @ 200   = 2000\n--------------------------------------\nTOTAL: 2000        PAID: 2000 (cash)"
make no_payment      register "Noteworthy" 46 2.2 "10 bottle   2000"
make blank_photo     blank    "Menlo" 10 0 ""
make caption_line    register "Bradley Hand" 46 -1.0 "7 thermos   3500"
make register_yesterday register "Bradley Hand" 44 1.5 "27/11   4 thermos   1600   paid"
