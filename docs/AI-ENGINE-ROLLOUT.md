# Earshelf + Tapestry AI engine rollout

## What this change does

- Replaces the old small-model-first generation pool with task-aware provider ordering.
- Adds Groq GPT-OSS 120B, Gemini 3.8 Flash, Cloudflare Workers AI Qwen 3.8 27B, and OpenRouter Free adapters.
- Uses round-robin rotation by default, with health-based cooldown, validate-then-failover (a response that fails its structured-JSON validation fails over to the next provider; one same-provider retry is allowed for a malformed-JSON reply only, and any other failure — 429s, provider errors, timeouts, empty output — fails over immediately), and failover after a second invalid response.
- Keeps the legacy `AI_PROVIDER` / `AI_API_KEY` / `AI_BASE_URL` provider working as the first configured member.
- Keeps Ollama available for embeddings. Its chat model is not used for generation unless `AI_OLLAMA_FALLBACK=true`.
- Adds per-provider request caps, conservative estimated spend limits, input/output size caps, request timeouts, and provider diagnostics.
- Adds Gemini consent to Earshelf Settings and Tapestry Profile. Consent is per signed-in account and per device, defaults to no, and can be changed later. The API only includes Gemini when the request explicitly carries consent.
- Adds Tavily search, with Brave Search as an optional fallback, plus a research → outline → article → evidence-audit pipeline.

## Coolify API environment

These are API-service variables, not Cloudflare Pages frontend variables. Do not put provider secrets in `VITE_*` variables.

Required for the recommended engine:

- `GROQ_API_KEY`
- `GOOGLE_AI_API_KEY` (or the accepted alias `GEMINI_API_KEY`)
- `CLOUDFLARE_AI_TOKEN` (or the accepted alias `CLOUDFLARE_API_TOKEN`)
- `CLOUDFLARE_ACCOUNT_ID` (Cloudflare account ID; not an API key)
- `OPENROUTER_API_KEY`
- `TAVILY_API_KEY`

Optional later:

- `BRAVE_SEARCH_API_KEY` — backup search provider. The code and Compose wiring are already present; add the key when ready.

Recommended defaults (already supplied by `deploy/docker-compose.yml`):

| Variable | Default | Meaning |
|---|---:|---|
| `AI_ROTATION` | `round-robin` | Rotate through healthy providers; fail over on errors. Set `failover` to prefer the first provider until it fails. |
| `AI_MAX_DAILY_USD` | `2` | Conservative estimated daily spend ceiling per provider (Gemini estimate uses the higher 2027 rate; Groq estimate is conservative). |
| `AI_MAX_OUTPUT_TOKENS` | `6000` | Hard cap on generated output tokens per request. |
| `AI_MAX_INPUT_CHARS` | `180000` | Hard cap on prompt + context characters per request. |
| `AI_PROVIDER_CONCURRENCY` | `4` | Maximum simultaneous requests per provider; overflow fails over to another provider. |
| `AI_GROQ_DAILY_REQUESTS` | `500` | Per-process daily request safeguard. |
| `AI_GEMINI_DAILY_REQUESTS` | `100` | Per-process daily request safeguard. |
| `AI_CLOUDFLARE_DAILY_REQUESTS` | `25` | Per-process daily request safeguard. Consider lowering if staying within the free Neurons allocation is essential. |
| `AI_DEFAULT_DAILY_REQUESTS` | `100` | Daily cap for any configured legacy/custom provider without its own cap. |
| `AI_ANTHROPIC_DAILY_REQUESTS` | `100` | Daily cap for the preserved legacy Anthropic provider. |
| `AI_OPENROUTER_DAILY_REQUESTS` | `40` | Conservative cap below the commonly published free-model daily limit. |
| `TAVILY_MAX_DAILY_CREDITS` | `30` | Each advanced Tavily search reserves two credits. |
| `BRAVE_MAX_DAILY_REQUESTS` | `30` | Daily fallback search cap. |
| `AI_OLLAMA_FALLBACK` | `false` | Keep Ollama out of generation unless explicitly enabled. |
| `AI_EXTRA_BASE_URL` | — | Optional extra strong model through the same rotation interface (any OpenAI-compatible endpoint). With no base URL the entry is skipped. |
| `AI_EXTRA_API_KEY` / `AI_EXTRA_MODEL` / `AI_EXTRA_LABEL` / `AI_EXTRA_TIMEOUT_MS` | — | Settings for the extra provider above. It is appended after the built-ins, so task-aware ordering is preserved. |

Request and estimated-spend counters are in-memory per API process, backed by the durable daily counters described above (migration `0064`); they are still an application safety rail, not a substitute for vendor billing alerts, hard account limits or a durable monthly finance ledger. Set hard spending limits/alerts in Groq, Google, Cloudflare and OpenRouter dashboards as well.

## Additional providers and TTS engines (evaluated, non-breaking)

- Additional generation providers are added only through the existing rotation interfaces: any OpenAI-compatible endpoint can be appended to the pool via its env-configured entry (base URL, key, model, caps). A provider with a missing key is skipped — features keep working with only the existing providers, and configured providers show up in the `/status` diagnostics (`aiProviders`).
- Task-aware ordering is preserved (simple tasks reach the fast providers first; research/complex tasks reach the stronger ones first). No ordering shortcuts were added for new providers.
- Additional open-source / Z-style TTS engines beside Kokoro and Deepgram were evaluated. The current pipeline contract (chunked synthesis with PCM in / MP3 out, pooled concurrency, streaming-friendly per-chunk latency) is matched today by the OpenAI-compatible engine shape (`makeOpenAiLike`). Engines that cannot meet the chunk/streaming contract are documented as **Phase 2** and are not wired in; nothing in the existing TTS path changed.
- **Z.ai open voice (GLM) is now wired in.** Z.ai's open-source voice model (GLM-TTS / GLM-4-Voice) can be served by any OpenAI `/audio/speech`-compatible wrapper, which satisfies the chunk/streaming contract, so it runs through the same `makeOpenAiLike` engine. Configure `ZAI_TTS_BASE_URL` (plus optional `ZAI_TTS_API_KEY`, `ZAI_TTS_MODEL`, `ZAI_TTS_VOICES`, `ZAI_TTS_FORMAT`, `ZAI_TTS_VOICE_FEMALE`, `ZAI_TTS_VOICE_MALE`) on the Coolify service and it appears in the app's Engine list as **“Z.ai open voice (GLM)”** beside Kokoro and Deepgram, and joins the Auto rotation. Unconfigured = skipped, so deployments without it behave exactly as before.

## Durable daily counters

Migration `0064_ai_daily_usage.sql` adds an `ai_daily_usage` table plus a `bump_ai_daily_usage` RPC. On API startup the service loads today's rows into its in-memory counters, and each billable request is persisted through the RPC (fire-and-forget). Consequences:

- After an API restart, users can no longer exceed the daily AI quotas only because the in-memory counters reset.
- Several API instances add up instead of overwriting each other (the RPC sums on conflict).
- If persistence is unavailable, the service fails open: the API keeps running, a single warning is logged, and the in-memory limits apply at half strength until persistence is back.

## Rotation behaviour (validate-then-failover)

`makeRotation` in `services/api/src/ai/rotation.ts` works like this: each request starts with the next healthy provider in the pool; the reply is validated by the caller's `validate` function; a reply that fails validation is retried ONCE on the same provider (a malformed-JSON reply often comes back correct on a second try) and then fails over to the next provider. Any other failure — HTTP 429/5xx, timeout, empty output, network error — fails over immediately with no same-provider retry. A provider that failed is rested for a while (see `restFor`) and skipped. If everyone is resting, the one that comes back soonest is tried anyway, so a request is never refused only because of the rest timers.

## Task routing

- Simple summaries, quizzes and flashcards: Groq → Cloudflare → Gemini (only with consent) → OpenRouter.
- Document questions and ordinary synthesis: Groq → Gemini (only with consent) → Cloudflare → OpenRouter.
- Complex questions, library synthesis and research verification: Gemini (only with consent) → Groq → Cloudflare → OpenRouter.
- Tapestry tasks: Groq → Cloudflare → Gemini (only with consent) → OpenRouter.

The actual sequence is filtered to configured providers. Missing keys do not prevent API startup. Ollama is appended only when explicitly enabled.

## Gemini consent

The browser stores `earshelf-gemini-consent:<user-id>` or `tapestry-gemini-consent:<user-id>` in local storage. The API client sends `X-AI-Gemini-Consent: yes` only for an explicit Allow choice. Missing consent, Don't allow, signed-out requests and direct API calls without the header all exclude Gemini. This is device-local consent; each device asks separately. No database migration is needed.

The consent copy explains that Google AI Studio's free tier may use submitted content to improve Google products. Users who do not want that processing should choose Don't allow. Paid-tier data terms differ; the app does not infer which Google billing tier the owner has enabled.

## Research article endpoint

`POST /v1/ai/research-article`

Authenticated JSON body:

```json
{ "prompt": "Explain the current evidence and practical implications of ..." }
```

The route first interprets the assignment and creates up to two complementary search queries, then searches, drafts and independently audits the result. The route is plan-gated using the existing Earshelf `summaries` entitlement and charges three AI requests because it runs three model stages. It returns `{ title, summary, markdown, sources, caveats, researchedAt }`. Search providers run in this order, skipping any that are not configured: Tavily (deep content) → Firecrawl (scrape) → Brave (broad web) → SearXNG (self-hosted). Source pages are safely fetched and extracted when search snippets are too short. Citations are restricted to retrieved source IDs, and the article must pass a separate evidence audit before it is returned.

This repository currently has URL-to-library import, but no existing user-facing article-authoring screen. The research API is implemented without changing the import flow or adding an unrequested UI entry point.

## Ollama transition

Do not delete the Ollama service or volume in this release. If no dedicated embedding provider is configured, the existing embedding setup still uses Ollama (`all-minilm`, 384 dimensions). The chat model remains installed but is excluded from normal generation. Set `AI_OLLAMA_FALLBACK=true` only if you intentionally want it as the final private generation fallback.

## Deployment

1. Add/confirm the variables above in the Coolify API service. Add `CLOUDFLARE_ACCOUNT_ID` if not already present. Add `TAVILY_API_KEY` if it is not already present. Brave can be added later.
2. Deploy the API service through Coolify so the updated Compose environment reaches the container.
3. Deploy both frontends through Cloudflare Pages so the consent controls and per-account consent header are available.
4. Check the API `/status` response. `aiProviders` should show configured providers, active models, successes/failures, cooldowns, average/last latency, estimated token usage/cost and today's request counts. It never returns keys.
5. Test one Earshelf summary, one Earshelf document question, one Tapestry AI task with Gemini declined, and (after enabling consent) one task with Gemini allowed.
6. Test the research endpoint only after Tavily is configured. Add Brave later and verify it can take over if Tavily is unavailable.

No Supabase migration is included. No TTS engine or Deepgram configuration is changed. No frontend environment secrets are required.
