// Worker entry: the front door. It applies a rate limit, then routes to the MCP server.
//   /mcp                   the public council, text only
//   /private/<code>/mcp    the same council with voices, for whoever has the code
//   /sound/<token>         the sound behind a Play button
// The web page at / is served from the public/ folder.
import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";
import { soundResponse, type VoiceSetup } from "./voice";

interface Env {
  RATE_LIMITER?: RateLimit;
  /** Secrets, set in Cloudflare. Without both, the council is text only. */
  ELEVENLABS_API_KEY?: string;
  PRIVATE_CODE?: string;
  ELEVENLABS_MODEL?: string;
  /** Only for the checks: a pretend ElevenLabs. */
  ELEVENLABS_URL?: string;
}

const mcp = createMcpHandler(() => createServer(), { route: "/mcp" });

function voiceSetup(origin: string, env: Env, ctx: ExecutionContext): VoiceSetup | null {
  // A short code could be guessed, so it doesn't count.
  if (!env.ELEVENLABS_API_KEY || !env.PRIVATE_CODE || env.PRIVATE_CODE.length < 24) return null;
  return {
    origin, apiKey: env.ELEVENLABS_API_KEY, code: env.PRIVATE_CODE, model: env.ELEVENLABS_MODEL, url: env.ELEVENLABS_URL,
    later: (work) => ctx.waitUntil(work),
  };
}

/** Compares without giving away, by how long it takes, how much of a guess was right. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    const code = /^\/private\/([^/]+)\/mcp$/.exec(pathname)?.[1];
    const token = /^\/sound\/([\w-]+\.[\w-]+)$/.exec(pathname)?.[1];

    if (pathname === "/mcp" || code || token) {
      // One counter per caller address, so a stray loop cannot run up a bill.
      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      if (env.RATE_LIMITER) {
        const { success } = await env.RATE_LIMITER.limit({ key: ip });
        if (!success) {
          return new Response("Too many requests. Please wait a minute and try again.", {
            status: 429,
            headers: { "retry-after": "60" },
          });
        }
      }
      if (pathname === "/mcp") return mcp(request, env, ctx);

      const voices = voiceSetup(origin, env, ctx);
      if (voices && token) return soundResponse(request, voices, token);
      if (voices && code && (await same(code, voices.code))) {
        return createMcpHandler(() => createServer(voices), { route: pathname })(request, env, ctx);
      }
      return new Response("Not found", { status: 404 });
    }

    if (pathname === "/sse") {
      return new Response(
        "This server speaks Streamable HTTP only. Use the same address ending in /mcp instead of /sse.",
        { status: 404 }
      );
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
