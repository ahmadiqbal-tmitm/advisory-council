#!/bin/zsh
# Copies the private council address (the one with voices), ready to paste into Claude. It isn't shown on screen.
cd "$(dirname "$0")"
CODE="$(sed -n 's/^PRIVATE_CODE=//p' .dev.vars 2>/dev/null)"
if [ -z "$CODE" ]; then echo "There's no private address yet. Run ./add-voice-key.sh first."; exit 1; fi
print -rn -- "https://advisorycouncil.ahmads.build/private/$CODE/mcp" | pbcopy
echo "Copied. Paste it into Claude with Command-V. Keep it to yourself: anyone who has it can use your voices."
