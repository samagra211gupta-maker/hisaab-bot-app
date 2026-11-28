#!/bin/zsh
# Makes the test voice notes with the Mac's built-in voices, in WhatsApp's voice-note
# format (OGG / Opus, mono, 16 kHz). Re-run only if you change a sentence below.
cd "$(dirname "$0")" || exit 1
make() { # name voice text
  say -v "$2" -o "/tmp/pg_$1.aiff" "$3" && \
  ffmpeg -loglevel error -y -i "/tmp/pg_$1.aiff" -ac 1 -ar 16000 -c:a libopus -b:a 24k "$1.ogg" && rm "/tmp/pg_$1.aiff" && echo "made $1.ogg"
}
make sale_simple   Lekha "दस बोतल दो हज़ार, पूरा पेमेंट"
make prd           Lekha "पच्चीस व्हाइट मग शर्मा जी को, पाँच हज़ार में, दो हज़ार मिले, बाकी तीस तारीख तक"
make dhai_sau      Lekha "पाँच कीचेन ढाई सौ में, पूरा पेमेंट"
make saadhe        Lekha "सात थर्मस साढ़े तीन हज़ार में, पूरा पेमेंट"
make no_payment    Lekha "दस बोतल दो हज़ार"
make answer_poora  Lekha "हाँ, पूरा पेमेंट मिल गया"
# The founder's 28 Nov phone test: "tees hazaar" by mistake, then a correction
make founder_note1 Lekha "शर्मा जी को पच्चीस व्हाइट मग पाँच हज़ार में, दो हज़ार मिले, बाकी तीस हज़ार, बाकी तीस तारीख तक"
make founder_note2 Lekha "तीस हज़ार गलती से मैंने बोल दिया, तीस तारीख बोलना था, कि दो हज़ार मिला, बाकी तीस तारीख तक मिलेगा"
make english       Rishi "Ten bottles, two thousand rupees, fully paid"
# 2 seconds of silence
ffmpeg -loglevel error -y -f lavfi -i anullsrc=r=16000:cl=mono -t 2 -c:a libopus -b:a 24k silence.ogg && echo "made silence.ogg"
# 3 seconds of soft background noise (no speech): reaches Gemini, which must say "unclear"
ffmpeg -loglevel error -y -f lavfi -i "anoisesrc=d=3:c=brown:r=16000:a=0.05" -ac 1 -c:a libopus -b:a 24k noise.ogg && echo "made noise.ogg"
