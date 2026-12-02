// APInex as the brain: one key, one OpenAI-compatible base URL for many models.
// Base URL and billing per the developers page: https://apinex.bond/developers
// One OpenAI-compatible base URL and one API key for chat models from multiple providers
// plus HTTP tools (web, Twitter/X, voice). Prepaid token billing.
// From $0.04 per 1M tokens — per-model input/output $/1M billing, pay-as-you-go,
// no subscription. Top up in USD, models and tools share one balance.

import { providerRegistry, stream } from '@kenkaiiii/gg-ai';

export const APINEX_BASE_URL = 'https://api.apinex.bond/v1';

// APInex models that are directly curated (the most popular ones from the catalog).
// These are OpenAI-compatible chat model IDs used with the /v1/chat/completions endpoint.
export const APINEX_MODELS = [
  'openai/gpt-4o-mini',
  'openai/gpt-4o',
  'anthropic/claude-3.5-sonnet',
  'google/gemini-1.5-flash',
  'openai/gpt-3.5-turbo',
];

export function apiNexFetch(options) {
  const send = options.fetch ?? fetch;
  return (url, init) => {
    // APInex strips OpenAI-only fields (prompt_cache_*, reasoning_content) at the wire,
    // just like Groq does, because its endpoint is wire-compatible but not identical.
    if (typeof init?.body === 'string') {
      try { init = { ...init, body: JSON.stringify(stripOpenAIOnly(JSON.parse(init.body))) }; } catch { /* not JSON: send as-is */ }
    }
    return send(url, init);
  };
}

// Strip OpenAI-only fields that APInex's endpoint doesn't understand.
function stripOpenAIOnly(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('prompt_cache_')) continue;
    if (k === 'reasoning_content') continue;
    copy[k] = v;
  }
  return copy;
}

// Register APInex as an OpenAI-compatible provider with gg-ai's transport.
// APInex uses a single base URL and a single API key for all its models and tools.
providerRegistry.register('apinex', {
  stream: (options) => stream({ ...options, provider: 'openai', baseUrl: APINEX_BASE_URL, fetch: apiNexFetch(options) }),
});