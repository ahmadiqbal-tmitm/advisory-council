// Checks the live private council with the real voices. Reads the code from .dev.vars and never shows it.
// Makes one short sound, which costs about a penny.
import { readFileSync } from "node:fs";
const base = "https://advisorycouncil.ahmads.build";
const code = /^PRIVATE_CODE=(.+)$/m.exec(readFileSync(new URL("../.dev.vars", import.meta.url), "utf8"))[1].trim();
let failed = 0;
const check = (label, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`); };
const post = (path, method, params) => fetch(base + path, {
  method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
});
const rpc = async (...a) => { const t = await (await post(...a)).text(); return JSON.parse(t.split("\n").find((l) => l.startsWith("data: "))?.slice(6) ?? t); };
const PRIVATE = `/private/${code}/mcp`;
const pub = (await rpc("/mcp", "tools/list", {})).result.tools;
check("public: five tools, no voices", pub.length === 5 && !JSON.stringify(pub).includes("speak_aloud"));
const ask = { name: "ask_sun_tzu", arguments: { question: "A bigger competitor just copied my product. What now?" } };
const [a, b] = [await rpc("/mcp", "tools/call", ask), await rpc(PRIVATE, "tools/call", ask)].map((r) => r.result.content[0].text);
check("private: the same material, plus how to speak", b.startsWith(a) && b.includes("SAYING IT ALOUD"));
check("a wrong code is refused", (await post("/private/wrong-code-wrong-code-12345/mcp", "tools/list", {})).status === 404);
const said = await rpc(PRIVATE, "tools/call", { name: "speak_aloud", arguments: { turns: [{ advisor: "socrates", words: "Good. Now we can hear each other." }] } });
const url = said.result.structuredContent.turns[0].url;
check("the player's link is on our address", url.startsWith(`${base}/sound/`));
let t = Date.now();
const first = await fetch(url, { headers: { range: "bytes=0-1" } }); await first.arrayBuffer();
check("real sound, sent in parts", first.status === 206, `${first.headers.get("content-range")}, ${Date.now() - t} ms`);
await new Promise((r) => setTimeout(r, 1000)); t = Date.now();
const again = await fetch(url), size = (await again.arrayBuffer()).byteLength;
check("the whole sound", again.status === 200 && size > 10000, `${size} bytes, ${Date.now() - t} ms the second time`);
console.log(failed ? `${failed} check(s) FAILED` : "All live checks passed");
process.exit(failed ? 1 : 0);
