// Shared Claude access for the Agent and the Landlord.
//
// On a Sprite, calls go through the Sprites connector gateway (the required
// "Sprites connector"): set ANTHROPIC_GATEWAY_URL to the Anthropic connector's
// gateway base, e.g. https://api.sprites.dev/v1/gateway/anthropic/<connection_id>
// The gateway attaches the real credential, so no API key lives on the Sprite.
//
// Locally, the SDK resolves credentials normally (ANTHROPIC_API_KEY or `ant auth login`).
// MOCK_BRAIN=1 skips Claude entirely so you can test the game for free.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

export const MODELS = {
  cheap: process.env.CHEAP_MODEL || "claude-haiku-5-5",
  smart: process.env.SMART_MODEL || "claude-opus-5-5",
};

export const MOCK = process.env.MOCK_BRAIN === "1";

// USD per million tokens (Claude API list prices). 1 credit = 1 US cent.
// Haiku 5.5 has a second, higher rate card for prompts over 100K tokens.
const num = (v, d) => (v === undefined || v === "" ? d : Number(v));
export const PRICES = {
  cheap: {
    input: num(process.env.CHEAP_IN_PRICE, 0.1),
    output: num(process.env.CHEAP_OUT_PRICE, 0.5),
    long: { over: 100_000, input: 0.5, output: 2.5 },
  },
  smart: { input: num(process.env.SMART_IN_PRICE, 4), output: num(process.env.SMART_OUT_PRICE, 20) },
};

/** What a call cost, in credits (cents), from the API's usage block. Thinking tokens count as output. */
export function creditsFor(tier, usage = {}) {
  const p = PRICES[tier] || PRICES.smart;
  const fresh = usage.input_tokens || 0;
  const write = usage.cache_creation_input_tokens || 0;
  const read = usage.cache_read_input_tokens || 0;
  const out = usage.output_tokens || 0;
  const rate = p.long && fresh + write + read > p.long.over ? p.long : p;
  const usd = ((fresh + write * 1.25 + read * 0.1) * rate.input + out * rate.output) / 1e6;
  return Math.round(usd * 100 * 10000) / 10000;
}

// Rough token counts for the mock brain, so the game economy behaves like the real one.
const IMAGE_TOKENS = 1600;
function mockUsage(tier, { system, prompt, images }, data) {
  const input = Math.ceil(((system?.length || 0) + prompt.length) / 4) + images.length * IMAGE_TOKENS;
  const thinking = tier === "smart" ? 1500 : 300;
  return { input_tokens: input, output_tokens: Math.ceil(JSON.stringify(data).length / 4) + thinking };
}

let client = null;
function getClient() {
  if (client) return client;
  const gateway = process.env.ANTHROPIC_GATEWAY_URL;
  client = gateway
    ? // The gateway injects the stored credential; the SDK just needs a placeholder key.
      new Anthropic({ baseURL: gateway.replace(/\/$/, ""), apiKey: "sprites-gateway" })
    : new Anthropic();
  return client;
}

/**
 * Ask Claude for a JSON object matching a zod schema.
 * Returns { data, usage, model } or throws.
 */
export async function askJSON({ tier, system, prompt, schema, effort = "low", maxTokens = 4000, images = [], mock }) {
  const model = MODELS[tier];
  if (MOCK) {
    const data = mock();
    return { data, usage: mockUsage(tier, { system, prompt, images }, data), model: `mock-${tier}` };
  }

  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [
      {
        role: "user",
        // Images (e.g. a reference screenshot) go before the text that refers to them.
        content: [
          ...images.map((img) => ({
            type: "image",
            source: { type: "base64", media_type: img.mediaType, data: img.data },
          })),
          { type: "text", text: prompt },
        ],
      },
    ],
    output_config: { effort, format: zodOutputFormat(schema) },
  };

  // Opus 5.5 gets a server-side refusal fallback so a classifier decline doesn't stall the game.
  const response =
    tier === "smart"
      ? await getClient().beta.messages.parse({
          ...params,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        })
      : await getClient().messages.parse(params);

  if (response.stop_reason === "refusal") {
    throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
  }
  if (!response.parsed_output) {
    throw new Error(`No parsable output (stop_reason=${response.stop_reason})`);
  }
  return { data: response.parsed_output, usage: response.usage, model };
}
