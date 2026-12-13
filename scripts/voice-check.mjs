// Checks the private address, the voices and the links, with a pretend ElevenLabs. Costs nothing, needs no key.
//   npm run check:voices            (add -- --serve to leave it running for a look at the card)
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CODE = "pretend-code-pretend-code-1234", KEY = "pretend-key";
const asked = [];
let broken = false;
const sound = readFileSync(new URL("../trial/public/test-sound.m4a", import.meta.url));
const pretend = createServer(async (req, res) => {
  const parts = [];
  for await (const p of req) parts.push(p);
  asked.push({ url: req.url, key: req.headers["xi-api-key"], body: JSON.parse(Buffer.concat(parts)) });
  if (broken) { res.statusCode = 401; res.end('{"detail":{"status":"quota_exceeded"}}'); } else res.end(sound);
}).listen(8797, "127.0.0.1");

// Runs the council on this machine. Its settings come from a temporary file, so a real key is never used here.
const folder = mkdtempSync(join(tmpdir(), "council-")), running = [];
async function start(port, settings) {
  const file = join(folder, `${port}.env`);
  writeFileSync(file, Object.entries(settings).map(([k, v]) => `${k}=${v}\n`).join("") || "EMPTY=1\n");
  const p = spawn("npx", ["wrangler", "dev", "--port", port, "--inspector-port", port + 100, "--env-file", file, "--local-upstream", `localhost:${port}`, "--upstream-protocol", "http"], { stdio: "ignore", detached: true });
  running.push(p);
  for (let i = 0; i < 120; i++) {
    try { await fetch(`http://localhost:${port}/mcp`); return `http://localhost:${port}`; }
    catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  throw new Error("The council didn't start.");
}
const finish = (code) => { running.forEach((p) => { try { process.kill(-p.pid); } catch {} }); pretend.close(); process.exit(code); };
process.on("SIGINT", () => finish(0)); process.on("SIGTERM", () => finish(0));
process.on("uncaughtException", (e) => { console.error(e); finish(1); });
const base = await start(8799, { ELEVENLABS_API_KEY: KEY, PRIVATE_CODE: CODE, ELEVENLABS_URL: "http://127.0.0.1:8797" });

let failed = 0;
const check = (label, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`); };
const post = (path, method, params, b = base) => fetch(b + path, {
  method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
});
const rpc = async (...a) => { const t = await (await post(...a)).text(); return JSON.parse(t.split("\n").find((l) => l.startsWith("data: "))?.slice(6) ?? t); };
const PRIVATE = `/private/${CODE}/mcp`;
const names = async (path) => (await rpc(path, "tools/list", {})).result.tools.map((t) => t.name);

const open = await names("/mcp");
check("the public council still has exactly its five tools", open.length === 5 && !open.includes("speak_aloud"), open.join(", "));
const ask = { name: "ask_sun_tzu", arguments: { question: "A bigger competitor copied my product." } };
check("the public council's answers don't mention speaking", !JSON.stringify(await rpc("/mcp", "tools/call", ask)).includes("speak_aloud"));
check("the public council refuses speak_aloud", !!(await rpc("/mcp", "tools/call", { name: "speak_aloud", arguments: { turns: [{ advisor: "socrates", words: "Hi." }] } })).error);
check("a wrong code is refused", (await post("/private/wrong-code-wrong-code-12345/mcp", "tools/list", {})).status === 404);
check("the private council has the five tools and the player", (await names(PRIVATE)).length === 7);
check("the private council is told how to speak", JSON.stringify(await rpc(PRIVATE, "tools/call", ask)).includes("SAYING IT ALOUD"));

// Different words each run, because sound is kept for a day.
const words = `Hold the ground they cannot copy. Ünïcode too: 孫子. ${Date.now()}`;
const all = ["socrates", "sun-tzu", "mcluhan", "marcus-aurelius"];
const r = (await rpc(PRIVATE, "tools/call", { name: "speak_aloud", arguments: { turns: all.map((advisor) => ({ advisor, words })) } })).result;
const turns = r.structuredContent.turns;
check("speak_aloud gives one link per advisor", turns.length === 4 && turns.every((t) => t.url.startsWith(`${base}/sound/`)), turns.map((t) => t.name).join(", "));
check("nothing is sent to ElevenLabs before Play", asked.length === 0);
check("links don't show the words", !turns.some((t) => /hold|ground/i.test(decodeURIComponent(t.url))), `${turns[0].url.length} characters`);

const part = await fetch(turns[0].url, { headers: { range: "bytes=0-1" } });
check("sound can be sent in parts, for iPhones", part.status === 206 && (await part.arrayBuffer()).byteLength === 2, part.headers.get("content-range"));
const whole = await fetch(turns[0].url);
check("the whole sound arrives", whole.status === 200 && (await whole.arrayBuffer()).byteLength === sound.length);
check("playing again doesn't pay again", asked.length === 1, `${asked.length} request`);
for (const t of turns) await (await fetch(t.url)).arrayBuffer();
const used = asked.map((a) => /text-to-speech\/(\w+)/.exec(a.url)[1]);
check("each advisor has their own voice", new Set(used).size === 4 && used.length === 4);
check("the right words and key are used", asked.every((a) => a.body.text === words && a.key === KEY), asked[0].body.model_id);
const bad = turns[0].url.slice(0, -3) + (turns[0].url.endsWith("AAA") ? "BBB" : "AAA");
check("a changed link is refused", (await fetch(bad)).status === 404);
const back = (await rpc(PRIVATE, "tools/call", { name: "advisor_sound", arguments: { advisor: "mcluhan", words } })).result;
check("the card's second way works", Buffer.from(back.structuredContent.data, "base64").equals(sound));
check("an unknown advisor is refused", !!((x) => x.error || x.result.isError)(await rpc(PRIVATE, "tools/call", { name: "advisor_sound", arguments: { advisor: "plato", words } })));
check("a very long text is refused", !!((x) => x.error || x.result.isError)(await rpc(PRIVATE, "tools/call", { name: "advisor_sound", arguments: { advisor: "mcluhan", words: "a".repeat(1501) } })));
broken = true;
const no = (await rpc(PRIVATE, "tools/call", { name: "advisor_sound", arguments: { advisor: "mcluhan", words: `New words ${Date.now()}.` } })).result;
check("if ElevenLabs fails, it says so politely", no.isError && !JSON.stringify(no).includes(KEY), no.content[0].text);
broken = false;

const bareUrl = await start(8796, {});
check("without a key, the public council works and there's no private one",
  (await rpc("/mcp", "tools/list", {}, bareUrl)).result.tools.length === 5 && (await post(PRIVATE, "tools/list", {}, bareUrl)).status === 404);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll voice checks passed");
if (process.argv.includes("--serve")) console.log(`Running at ${base}${PRIVATE}`);
else finish(failed ? 1 : 0);
