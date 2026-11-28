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
# Supplier purchase bills (Step 1: stock received)
make purchase_bill   bill     "Menlo" 28 -1.0 "SHARMA TRADERS - TAX INVOICE      Date: 28/11/2026\n----------------------------------------------\nItem                 Qty    Rate     Amount\nWater Bottle         100    80.00    8000.00\nBall Pen              50    13.00     650.00\n----------------------------------------------\nGRAND TOTAL                          8650.00"
make purchase_hand   register "Bradley Hand" 40 1.2 "Gupta Supplies   27/11\nwhite mug  200 x 38 = 7600\nmagic cup  50 x 52 = 2600\ntotal 10200"
make purchase_newitem bill    "Menlo" 28 0.8 "MEHTA & SONS                 29-11-2026\n-----------------------------------------\nThermos 500ml          20 x 180 =  3600\nSteel Jug              10 x 150 =  1500\n-----------------------------------------\nTotal                               5100"
