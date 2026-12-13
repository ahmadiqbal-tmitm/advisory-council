#!/bin/zsh
# Plays a short line in each advisor's voice. Run it again any time.
cd "$(dirname "$0")"
if [ ! -f .dev.vars ]; then echo "Add the key first: ./add-voice-key.sh"; exit 1; fi
exec .node/bin/node scripts/hear-voices.mjs
