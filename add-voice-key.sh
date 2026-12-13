#!/bin/zsh
# Asks for the council's ElevenLabs key, keeps it on this Mac only (.dev.vars), and plays each advisor's voice.
cd "$(dirname "$0")"
print -n "Paste the council's ElevenLabs key (it stays hidden), then press Return: "; read -rs KEY; echo
KEY="${KEY//[[:space:]]/}"
if [ -z "$KEY" ]; then echo "Nothing was pasted, so nothing was saved."; exit 1; fi
CODE="$(sed -n 's/^PRIVATE_CODE=//p' .dev.vars 2>/dev/null)"
[ -z "$CODE" ] && CODE="$(openssl rand -hex 20)"   # the secret part of the private address
(umask 077; printf 'ELEVENLABS_API_KEY=%s\nPRIVATE_CODE=%s\n' "$KEY" "$CODE" > .dev.vars); chmod 600 .dev.vars
unset KEY CODE
echo "Saved on this Mac. Turn your sound up: here are the four voices."; echo
exec ./hear-voices.sh
