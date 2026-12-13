// The advisors' voices, made with ElevenLabs. Only the private address has them.
//
// How it works: Claude writes the advisors' words, then calls `speak_aloud` with them. That shows a small card
// with Play buttons. Nothing is sent to ElevenLabs until someone presses Play, so an answer nobody plays costs nothing.
// The card's links hold the words in locked (encrypted) form, so there is nothing to store and nothing readable in a log.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { advisors } from "./material";
import card from "./card.html";

export interface VoiceSetup {
  /** The address the card plays sound from, such as https://advisorycouncil.ahmads.build */
  origin: string;
  apiKey: string;
  /** The secret part of the private address. Also locks the links. */
  code: string;
  model?: string;
  /** A pretend ElevenLabs, for the checks. */
  url?: string;
  later: (work: Promise<unknown>) => void;
}

const CARD = "ui://advisory-council/player-v1.html";
const CARD_TYPE = "text/html;profile=mcp-app";
const MAX_WORDS = 1500; // characters in one turn; an advisor's turn is about 500
const MAX_TURNS = 6;
const LINK_DAYS = 7;
const speakers = advisors.filter((a) => a.voice);

interface Turn {
  advisor: string;
  words: string;
}

// --- Links -----------------------------------------------------------------

const toText = (b: Uint8Array) =>
  btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const toBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function lock(code: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`council sound links|${code}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function makeLink(setup: VoiceSetup, turn: Turn): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new TextEncoder().encode(JSON.stringify({ ...turn, until: Date.now() + LINK_DAYS * 86_400_000 }));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await lock(setup.code), body));
  return `${setup.origin}/sound/${toText(iv)}.${toText(locked)}`;
}

/** Returns null for a link we didn't make, or one that is too old. */
export async function openLink(code: string, token: string): Promise<Turn | null> {
  try {
    const [iv, locked] = token.split(".").map(toBytes);
    const body = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await lock(code), locked);
    const { advisor, words, until } = JSON.parse(new TextDecoder().decode(body));
    return until > Date.now() ? { advisor, words } : null;
  } catch {
    return null;
  }
}

// --- Sound -----------------------------------------------------------------

/** An advisor's words as MP3. Kept for a day near the listener, so pressing Play again is free. */
async function speech(setup: VoiceSetup, turn: Turn, format: string): Promise<Uint8Array | null> {
  const voice = speakers.find((a) => a.id === turn.advisor)?.voice;
  const words = turn.words.trim();
  if (!voice || !words || words.length > MAX_WORDS) return null;
  const model = setup.model ?? "eleven_v4_turbo";

  const name = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode([setup.code, voice, model, format, words].join("|")));
  const kept = new Request(`${setup.origin}/kept-sound/${toText(new Uint8Array(name))}`);
  const found = await caches.default.match(kept);
  if (found) return new Uint8Array(await found.arrayBuffer());

  const made = await fetch(`${setup.url ?? "https://api.elevenlabs.io"}/v1/text-to-speech/${voice}?output_format=${format}`, {
    method: "POST",
    headers: { "xi-api-key": setup.apiKey, "content-type": "application/json" },
    body: JSON.stringify({ text: words, model_id: model }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!made?.ok) {
    // The reason only: never the words or the key.
    const reason = await made?.json<{ detail?: { status?: string } }>().catch(() => null);
    console.error(`ElevenLabs said no: ${made?.status ?? "no answer"} ${reason?.detail?.status ?? ""}`);
    return null;
  }
  const sound = new Uint8Array(await made.arrayBuffer());
  setup.later(
    caches.default.put(
      kept, new Response(sound, { headers: { "content-type": "audio/mpeg", "cache-control": "max-age=86400" } }))
  );
  return sound;
}

/** Answers the card's links. iPhones only play sound that can be sent in parts, so parts are supported. */
export async function soundResponse(request: Request, setup: VoiceSetup, token: string): Promise<Response> {
  const turn = await openLink(setup.code, token);
  if (!turn) return new Response("Not found", { status: 404 });
  const bytes = await speech(setup, turn, "mp3_44100_128");
  if (!bytes) return new Response("The voice isn't available right now.", { status: 502 });

  const headers: Record<string, string> = {
    "content-type": "audio/mpeg",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=3600",
  };
  const asked = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!asked || (!asked[1] && !asked[2])) return new Response(bytes, { headers });
  const start = asked[1] ? Number(asked[1]) : Math.max(0, bytes.length - Number(asked[2]));
  const end = asked[1] && asked[2] ? Math.min(Number(asked[2]), bytes.length - 1) : bytes.length - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${bytes.length}` } });
  }
  headers["content-range"] = `bytes ${start}-${end}/${bytes.length}`;
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}

// --- Tools -----------------------------------------------------------------

const advisorId = z.enum(speakers.map((a) => a.id) as [string, ...string[]]);
const turnShape = {
  advisor: advisorId.describe("Who is speaking."),
  words: z.string().min(1).max(MAX_WORDS).describe("Exactly what they say, as plain spoken text, without their name in front."),
};

export function addVoices(server: McpServer, setup: VoiceSetup): void {
  server.registerResource("player", CARD, { mimeType: CARD_TYPE }, async () => ({
    contents: [{
      uri: CARD, mimeType: CARD_TYPE, text: card,
      _meta: { ui: { csp: { resourceDomains: [setup.origin] }, prefersBorder: true } },
    }],
  }));

  server.registerTool(
    "speak_aloud",
    {
      title: "Let the advisors speak",
      description:
        "Shows a small player so the person can hear the advisors, each in their own AI voice. Call it once, after writing an advisor's reply, with the same words. Not for anything other than the advisors' own words.",
      inputSchema: { turns: z.array(z.object(turnShape)).min(1).max(MAX_TURNS) },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: CARD }, "ui/resourceUri": CARD },
    },
    async ({ turns }: { turns: Turn[] }) => ({
      content: [{ type: "text" as const, text: "The player is showing. Write nothing more." }],
      structuredContent: {
        turns: await Promise.all(turns.map(async (t) => ({
          ...t, name: speakers.find((a) => a.id === t.advisor)!.name, url: await makeLink(setup, t),
        }))),
      },
    })
  );

  // The card's second way to get the sound: if its link is too old, or the app won't play links.
  server.registerTool(
    "advisor_sound",
    {
      title: "Sound for the player",
      description: "Used by the player card only.",
      inputSchema: turnShape,
      annotations: { readOnlyHint: true },
      _meta: { ui: { visibility: ["app"] } },
    },
    async (turn: Turn) => {
      const sound = await speech(setup, turn, "mp3_22050_32"); // small, because it travels as text
      if (!sound) return { content: [{ type: "text" as const, text: "The voice isn't available right now." }], isError: true };
      return {
        content: [{ type: "text" as const, text: "Sound ready." }],
        structuredContent: { mimeType: "audio/mpeg", data: btoa(Array.from(sound, (b) => String.fromCharCode(b)).join("")) },
      };
    }
  );
}
