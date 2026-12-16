import { creemProductMap } from '../../../packages/billing/src/creem.ts';

const e = (k: string, d = ''): string => process.env[k] ?? d;
const num = (k: string, d: number): number => { const raw = e(k).trim(); if (!raw) return d; const n = Number(raw); return Number.isFinite(n) ? n : d; };
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
/** "kokoro:8880" is what is wanted, but people paste "http://kokoro:8880/" or ".../v1". All of those mean the same server. */
export const hostPort = (s: string): string => s.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').replace(/\/v1$/i, '');

// Ollama is retained for the existing embedding path and as an opt-in local generation fallback. Cloud providers are configured separately below.
const ollama = e('OLLAMA_BASE_URL').replace(/\/$/, '');
const aiKey = e('AI_API_KEY'), aiBase = e('AI_BASE_URL').replace(/\/$/, '');
const aiProvider = e('AI_PROVIDER') || (aiBase ? 'openai-compatible' : aiKey ? 'anthropic' : ollama ? 'openai-compatible' : 'anthropic');
const aiOllama = aiProvider === 'openai-compatible' && !aiKey && !aiBase && !!ollama;
const embedOllama = !e('EMBED_API_KEY') && !e('EMBED_BASE_URL') && !!ollama;

// Cloud AI providers. Only configured providers are eligible; Gemini is additionally gated by explicit per-user consent.
const aiPool = [
  { id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', key: e('GROQ_API_KEY'), model: e('GROQ_MODEL', 'openai/gpt-oss-120b'), timeoutMs: Math.max(5_000, Math.min(180_000, num('GROQ_TIMEOUT_MS', 45000))) },
  { id: 'gemini', label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: e('GOOGLE_AI_API_KEY') || e('GEMINI_API_KEY'), model: e('GOOGLE_AI_MODEL') || e('GEMINI_MODEL', 'gemini-3.8-flash'), timeoutMs: Math.max(5_000, Math.min(180_000, num('GOOGLE_AI_TIMEOUT_MS', 60000))) },
  { id: 'cloudflare', label: 'Cloudflare Workers AI', base: e('CLOUDFLARE_ACCOUNT_ID') ? `https://api.cloudflare.com/client/v4/accounts/${e('CLOUDFLARE_ACCOUNT_ID')}/ai/v1` : '', key: e('CLOUDFLARE_AI_TOKEN') || e('CLOUDFLARE_API_TOKEN'), model: e('CLOUDFLARE_AI_MODEL', '@cf/qwen/qwen3.8-27b'), timeoutMs: Math.max(5_000, Math.min(180_000, num('CLOUDFLARE_AI_TIMEOUT_MS', 60000))) },
  { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: e('OPENROUTER_API_KEY'), model: e('OPENROUTER_MODEL', 'openrouter/free'), timeoutMs: Math.max(5_000, Math.min(180_000, num('OPENROUTER_TIMEOUT_MS', 60000))) },
  // Provider expansion (spec §2.3): one extra strong model through the same rotation interface, configured entirely
  // from the environment (AI_EXTRA_BASE_URL / AI_EXTRA_API_KEY / AI_EXTRA_MODEL). No key set = skipped, so features
  // keep working with only the built-in providers, and task-aware ordering still applies afterwards.
  ...(e('AI_EXTRA_BASE_URL') ? [{ id: 'extra', label: e('AI_EXTRA_LABEL') || 'Configured extra provider', base: e('AI_EXTRA_BASE_URL').replace(/\/+$/, ''), key: e('AI_EXTRA_API_KEY'), model: e('AI_EXTRA_MODEL', 'default'), timeoutMs: Math.max(5_000, Math.min(180_000, num('AI_EXTRA_TIMEOUT_MS', 60000))) }] : []),
  // Kept for embeddings and optional private fallback; disabled for generation unless explicitly enabled.
  { id: 'ollama', label: 'Ollama (local)', base: ollama, key: '', model: e('OLLAMA_CHAT_MODEL', 'qwen2.5:3b'), timeoutMs: 120_000 },
].filter((p) => !!p.base && (p.id === 'ollama' ? e('AI_OLLAMA_FALLBACK') === 'true' : !!p.key));

/** Extra open-source voice engines (any server that speaks the OpenAI /audio/speech format), numbered TTS_POOL_1_* to TTS_POOL_4_*. */
const ttsPool = [1, 2, 3, 4].map((n) => {
  const k = (x: string) => e(`TTS_POOL_${n}_${x}`);
  return { n, id: `pool${n}`, label: k('LABEL') || `Open voice ${n}`, base: k('BASE_URL').replace(/\/+$/, ''), key: k('API_KEY'), model: k('MODEL') || 'tts-1',
    format: (k('FORMAT') || 'mp3') as 'pcm' | 'mp3' | 'wav', voices: list(k('VOICES')), female: k('VOICE_FEMALE'), male: k('VOICE_MALE'), sampleRate: Number(k('SAMPLE_RATE') || '24000'), concurrency: Number(k('CONCURRENCY') || '2') };
}).filter((p) => !!p.base);

export const config = {
  port: Number(e('PORT', '10000')),
  /** Optional: the public address of this API, if it cannot be worked out from the request. Used in podcast feed links. */
  publicApiUrl: e('PUBLIC_API_URL'),
  cloudflare: {
    internalToken: e('CLOUDFLARE_INTERNAL_TOKEN'),
    workers: {
      earshelf: e('EARSHELF_DATA_WORKER_URL', e('EARSHELF_AUTH_URL', 'https://earshelf-api.buildingsaasapps.workers.dev')).replace(/\/$/, ''),
      tapestry: e('TAPESTRY_DATA_WORKER_URL', e('TAPESTRY_AUTH_URL', 'https://tapestry-api.buildingsaasapps.workers.dev')).replace(/\/$/, ''),
    },
  },
  // Keep the two production Pages origins enabled even when ALLOWED_ORIGINS is omitted.
  // Operators can add preview/custom domains through ALLOWED_ORIGINS without losing these defaults.
  allowedOrigins: [...new Set([
    'https://earshelf.pages.dev',
    'https://tapestry-29h.pages.dev',
    'https://earshelf.lehemnetwork.org',
    'https://tapestry.lehemnetwork.org',
    // The team dashboard is its own Pages project and talks to this API directly (admin/config.js).
    'https://admin.pages.dev',
    'http://localhost:5173',
    'http://localhost:4173',
    'http://localhost:5174',
    'http://localhost:4174',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:5174',
    ...list(e('ALLOWED_ORIGINS')),
  ])],
  authWorkers: {
    earshelf: e('EARSHELF_AUTH_URL', 'https://earshelf-api.buildingsaasapps.workers.dev').replace(/\/$/, ''),
    tapestry: e('TAPESTRY_AUTH_URL', 'https://tapestry-api.buildingsaasapps.workers.dev').replace(/\/$/, ''),
  },
  ls: { secret: '', plus: '', pro: '', tapestryPlus: '', tapestryPro: '' }, // Lemon Squeezy removed — Creem only
  // Creem is the payment provider. Lemon Squeezy above is kept only so an old webhook does not break; new sales go through Creem.
  creem: { apiKey: e('CREEM_API_KEY'), webhookSecret: e('CREEM_WEBHOOK_SECRET'), testMode: e('CREEM_TEST_MODE') === 'true', products: creemProductMap(process.env) },
  // The owner(s) of the admin dashboard, by email. Everyone else on the team is added from the dashboard's Team page.
  admin: { superEmails: list(e('ADMIN_SUPER_EMAILS')).map((x) => x.toLowerCase()) },
  tapestry: { translationId: e('TAPESTRY_TRANSLATION_ID', 'engwebp'), adminUserIds: new Set(list(e('TAPESTRY_ADMIN_USER_IDS'))) },
  sentryDsn: e('SENTRY_DSN'),
  embed: { base: e('EMBED_BASE_URL').replace(/\/$/, '') || (embedOllama ? ollama : ''), key: e('EMBED_API_KEY'), model: e('EMBED_MODEL') || (embedOllama ? 'all-minilm' : 'text-embedding-3-small'), dims: 384 },
  tts: {
    sampleRate: 24000,
    kokoroHostPort: hostPort(e('TTS_KOKORO_HOSTPORT')),
    deepgram: {
      key: e('DEEPGRAM_API_KEY'),
      base: e('DEEPGRAM_BASE_URL', 'https://api.deepgram.com').replace(/\/$/, ''),
      model: e('TTS_DEEPGRAM_MODEL'),
      voices: list(e('TTS_DEEPGRAM_VOICES')),
    },
    eleven: { key: e('ELEVENLABS_API_KEY'), base: 'https://api.elevenlabs.io', model: e('ELEVENLABS_MODEL', 'eleven_multilingual_v2'), voiceIds: list(e('ELEVENLABS_VOICE_IDS')), concurrency: Number(e('ELEVENLABS_CONCURRENCY', '2')), stability: 0.5 },
    renderSlots: Number(e('TTS_RENDER_SLOTS', '2')),
    pool: ttsPool,
    // Z.ai's open-source voice model (GLM-TTS / GLM-4-Voice), served by any OpenAI /audio/speech-compatible
    // wrapper (self-hosted GLM-TTS server, vLLM/sglang deployment, or a hosted mirror). Unconfigured = skipped,
    // so the other engines keep working exactly as before. When set, it appears as its own choice in the
    // Engine list beside Kokoro and Deepgram and joins the Auto rotation.
    zai: {
      base: e('ZAI_TTS_BASE_URL').replace(/\/$/, ''),
      key: e('ZAI_TTS_API_KEY'),
      model: e('ZAI_TTS_MODEL', 'glm-tts'),
      voices: list(e('ZAI_TTS_VOICES', 'default')),
      format: (e('ZAI_TTS_FORMAT', 'mp3') || 'mp3') as 'pcm' | 'mp3' | 'wav',
      female: e('ZAI_TTS_VOICE_FEMALE', 'default'),
      male: e('ZAI_TTS_VOICE_MALE', 'default'),
      concurrency: Number(e('ZAI_TTS_CONCURRENCY', '2')),
    },
    /** Turn off the "Auto" voice that switches between engines. */
    autoEnabled: e('TTS_AUTO') !== 'off',
    openaiBase: e('TTS_OPENAI_BASE_URL').replace(/\/$/, ''),
    openaiKey: e('TTS_OPENAI_API_KEY'),
    openaiModel: e('TTS_OPENAI_MODEL', 'kokoro'),
    openaiFormat: e('TTS_OPENAI_FORMAT', 'pcm') as 'pcm' | 'mp3' | 'wav',
    openaiVoices: list(e('TTS_OPENAI_VOICES', 'af_heart,af_bella,af_nicole,am_michael,am_fenrir,bf_emma,bm_george')),
    edgeEnabled: e('EDGE_TTS_ENABLED') === 'true',
    edgeUsers: new Set(list(e('EDGE_TTS_ALLOWED_USER_IDS'))),
  },
  ai: {
    provider: aiProvider, key: aiKey, model: e('AI_MODEL') || (aiOllama ? 'qwen2.5:3b' : 'claude-haiku-4-5-20251001'), base: aiBase || (aiOllama ? ollama : ''),
    /** Legacy configuration marker: the bundled Ollama URL is the default local endpoint, not a separately configured custom provider. */
    usesOllamaDefault: aiOllama,
    pool: aiPool,
    rotation: (e('AI_ROTATION') === 'failover' ? 'failover' : 'round-robin') as 'round-robin' | 'failover',
    maxDailyUsd: Math.max(0, num('AI_MAX_DAILY_USD', 2)),
    maxOutputTokens: Math.max(64, Math.min(20_000, num('AI_MAX_OUTPUT_TOKENS', 6000))),
    maxInputChars: Math.max(10_000, Math.min(500_000, num('AI_MAX_INPUT_CHARS', 180000))),
    maxConcurrent: Math.max(1, Math.min(32, num('AI_PROVIDER_CONCURRENCY', 4))),
    dailyRequests: { groq: Math.max(0, num('AI_GROQ_DAILY_REQUESTS', 500)), gemini: Math.max(0, num('AI_GEMINI_DAILY_REQUESTS', 100)), cloudflare: Math.max(0, num('AI_CLOUDFLARE_DAILY_REQUESTS', 25)), openrouter: Math.max(0, num('AI_OPENROUTER_DAILY_REQUESTS', 40)), ollama: Math.max(0, num('AI_OLLAMA_DAILY_REQUESTS', 0)), anthropic: Math.max(0, num('AI_ANTHROPIC_DAILY_REQUESTS', 100)), default: Math.max(0, num('AI_DEFAULT_DAILY_REQUESTS', 100)) },
    research: { tavilyKey: e('TAVILY_API_KEY'), braveKey: e('BRAVE_SEARCH_API_KEY'), searxngUrl: e('SEARXNG_URL').replace(/\/$/, ''), firecrawlKey: e('FIRECRAWL_API_KEY'), firecrawlBaseUrl: (e('FIRECRAWL_BASE_URL') || 'https://api.firecrawl.dev').replace(/\/$/, ''), firecrawlSearchScrape: e('FIRECRAWL_SEARCH_SCRAPE', 'true') === 'true', maxResults: Math.min(10, Math.max(3, num('AI_RESEARCH_MAX_RESULTS', 8))), maxDailyCredits: Math.max(0, num('TAVILY_MAX_DAILY_CREDITS', 30)), braveMaxDailyRequests: Math.max(0, num('BRAVE_MAX_DAILY_REQUESTS', 30)) },
  },
};
