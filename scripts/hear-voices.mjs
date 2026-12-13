// Says one line in each advisor's voice and plays it on this Mac. Uses about 500 characters of ElevenLabs credit.
// The key comes from .dev.vars, which stays on this Mac and is never shown or uploaded to GitHub.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const key = /^ELEVENLABS_API_KEY=(.+)$/m.exec(readFileSync(`${root}.dev.vars`, "utf8"))?.[1].trim();
const LINES = {
  socrates: "Tell me, what do you mean by a good decision? Let us find out together, one small question at a time.",
  "sun-tzu": "Do not fight where your rival is strong. Choose the ground they cannot reach, and wait for the right moment.",
  mcluhan: "Look past what the machine says. Ask instead what it does to the people who live with it every day.",
  "marcus-aurelius": "You cannot command what others do. You can command your own answer to it, and that is enough for today.",
};
const WHY = {
  401: "ElevenLabs didn't accept the key. Check that it allows Text to Speech, and that its credit limit isn't used up.",
  402: "Your ElevenLabs plan doesn't allow this voice. It may need a paid plan.",
  404: "This voice isn't in the account the key belongs to.",
};
mkdirSync(`${root}voice-samples`, { recursive: true });
let failed = 0;
for (const a of JSON.parse(readFileSync(`${root}advisors.json`, "utf8")).filter((x) => x.voice)) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${a.voice}?output_format=mp3_44100_128`, {
    method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text: LINES[a.id] ?? `I am ${a.name}.`, model_id: "eleven_v4_turbo" }),
  }).catch(() => null);
  if (!r?.ok) {
    failed++;
    const detail = (await r?.json().catch(() => null))?.detail;
    console.log(`${a.name}: no sound. ${WHY[r?.status] ?? "ElevenLabs couldn't be reached, or had a problem."} (${r?.status ?? "no answer"} ${detail?.status ?? ""})`);
    continue;
  }
  const file = `${root}voice-samples/${a.id}.mp3`;
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  console.log(`Playing ${a.name}...`);
  execFileSync("afplay", [file]);
}
console.log(failed ? `\n${failed} voice(s) didn't work. Go back to Claude and say what it shows here.` : "\nThat's all four. Go back to Claude and say what you think.");
