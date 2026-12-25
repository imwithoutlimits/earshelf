# Finishora & WellGems

**Two thoughtful reading companions. One shared platform.**

Finishora helps people read, understand, remember, connect and
investigate the material in their personal library. WellGems helps
people discover, listen to, study and reflect on Scripture. Together,
they turn reading from a passive activity into a more connected and
useful experience.

This repository contains both applications and the shared services,
packages and Cloudflare Workers that support them.

------------------------------------------------------------------------

## Contents

-   [The products](#the-products)
-   [Finishora](#finishora)
-   [WellGems](#wellsgem)
-   [Shared platform](#shared-platform)
-   [Technology and architecture](#technology-and-architecture)
-   [Repository structure](#repository-structure)
-   [Getting started](#getting-started)
-   [Configuration](#configuration)
-   [Build, typecheck and tests](#build-typecheck-and-tests)
-   [Deployment overview](#deployment-overview)
-   [Security and privacy principles](#security-and-privacy-principles)
-   [Project status](#project-status)

## The products

### Finishora --- a personal reading and research library

Live at [finishora.app](https://finishora.app); marketing at [web.finishora.app](https://web.finishora.app). Shared API at [api.finishora.app](https://api.finishora.app); admin at [admin.finishora.app](https://admin.finishora.app) (alias admin.wellgems.app).

Finishora is designed for people who read books, articles, reports,
papers and other documents and want to do more with them than simply
open and finish them.

It brings document reading, natural narration, annotations, AI-assisted
understanding, learning tools, semantic library search and a multi-stage
Research Workstation into one environment. Research produced in the
Workstation can become a document in the user's library, where it can be
read, searched and listened to like other material.

### WellGems --- a Scripture reading and reflection companion

Live at [wellgems.app](https://wellgems.app); marketing at [web.wellgems.app](https://web.wellgems.app).

WellGems helps people engage with the Bible through reading, listening,
Scripture discovery, personal wells, reflection, journeys, memorisation
and study tools.

Its AI features are deliberately bounded. They help users find relevant
passages, prepare reflection prompts and organise study material;
Scripture remains the source text and the AI is not presented as a
spiritual authority.

The two applications share infrastructure and selected platform
capabilities while retaining distinct product experiences and data
boundaries.

------------------------------------------------------------------------

## Finishora

### Reading and document library

Finishora provides a personal library for supported reading material.
Documents can be imported, processed into a readable structure and
opened in the reader.

The reader is the centre of the experience. It supports reading
progress, navigation through document sections, annotations and
listening. Document processing includes text extraction and, where
configured and supported, OCR for scanned material.

The application includes:

-   A document library and reader.
-   Document import and processing.
-   Reading progress and navigation.
-   Highlights, bookmarks and notes.
-   Search within documents and across indexed library content.
-   Reading and listening preferences.
-   Offline-related capabilities subject to plan and device support.

### Natural narration and audio

Finishora can turn supported documents into spoken audio. The audio
system supports voice selection, narration preferences and server-side
voice generation. Available engines depend on deployment configuration
and provider availability.

The broader audio workflow includes chunked narration, playback
progress, audio delivery and export capabilities according to the user's
plan.

The application also includes a voice-input interaction: users can use
the voice control to speak an instruction that they would otherwise
type---for example, asking a question of their library. This is an input
method for interacting with application features; it is distinct from
text-to-speech narration.

### AI-assisted understanding

AI features are designed to work from the user's document content rather
than inventing material from an unrelated general answer.

Available workflows include:

-   **Summaries:** short overviews, timed briefings, executive summaries
    and beginner explanations.
-   **Structured extraction:** key arguments, action items, definitions,
    statistics, notable quotations, dates and names.
-   **Ask this document:** ask a question and receive an answer grounded
    in retrieved document passages, with references back to source
    sections.
-   **Help me understand:** explain material simply, identify takeaways,
    provide practical examples, test understanding, create flashcards
    and identify key things to remember.
-   **Quizzes:** multiple-choice, true/false and fill-in-the-blank
    learning questions.
-   **Flashcards:** generated cards can be saved into the review
    workflow.
-   **Table and figure explanations:** explanations use available table
    content, captions and surrounding document text. Figure explanations
    should not be interpreted as direct visual analysis of the image
    itself.
-   **Document comparison:** compare material from selected documents.
    The backend retrieval scoping should be verified before relying on
    this for strict two-document-only comparisons.

### Retention and spaced repetition

Generated flashcards can become part of a continuing review process
rather than remaining disposable AI output. The review experience uses
response grades such as Again, Hard, Good and Easy to schedule
subsequent reviews.

### Semantic search and library questions

When an embedding provider is configured and indexing is available,
Finishora can index document passages as vectors. The index records
document, section and block references so results can be connected back
to the reader.

This supports meaning-based search and **Ask your library**, which
retrieves relevant passages across the user's documents and asks the AI
to answer from those passages. Answers are expected to cite the
documents and sections used. If the available passages do not support an
answer, the system can say that the library does not appear to contain
it.

Semantic search is dependent on embedding configuration and successful
indexing. It complements, rather than removes the need for, ordinary
text search.

### Research Workstation

The Research Workstation is Finishora's multi-stage web research and
writing environment. It is designed to produce inspectable research
rather than an unsupported answer generated from model memory.

Its main workflows are:

1.  **Research the web:** investigate a question using configured
    web-search and page-extraction providers.
2.  **Ask your library:** answer questions using passages from the
    user's own documents.
3.  **Explore a topic:** discover related questions, perspectives and
    research directions.
4.  **My research:** return to saved projects, review progress and work
    with completed research.

A web research project can include an assignment, scope, audience,
freshness preference, instructions and a research depth:

  Depth             Intended source target    Intended article length
  --------------- ------------------------ --------------------------
  Quick                    Up to 8 sources       About 600--900 words
  Detailed                Up to 18 sources   About 1,500--2,500 words
  Comprehensive           Up to 36 sources   About 4,000--6,000 words

These are workflow targets, not guarantees that every run will find that
many useful independent sources.

The research pipeline can prepare an editable brief, gather web
material, extract source content, assess sources, draft a structured
article, audit claims against retrieved evidence and preserve caveats.
Projects and revisions are stored so that users can return to work,
request updates and ask follow-up questions.

Completed research can be added to the Finishora library and used with
the ordinary reader and listening experience.

Research quality still depends on the quality, freshness, independence
and accessibility of the sources retrieved. AI source assessments and
verification are aids to review, not a substitute for checking important
evidence.

### Other library capabilities

Depending on plan and configuration, Finishora also includes features
such as tags and search, sharing, private group vaults, audio export,
podcast feeds for finished audio, activity and reading statistics, and
push notifications.

------------------------------------------------------------------------

## WellGems

### Scripture reading and listening

WellGems provides access to Scripture translations available in its data
catalogue. Its reading experience supports passage navigation, listening
and related study activities.

The current production Scripture data includes the World English Bible
(WEB) translation loaded into WellGems's Cloudflare D1 database.
Translation availability is determined by the data actually installed
and enabled in the deployment.

Natural narration and listening use the shared audio service through the
WellGems API routing layer.

### Wells

A **well** is a named collection of Scripture passages around a theme,
need or area of study.

Users can:

-   Browse curated starter wells.
-   Create their own wells.
-   Add, remove and reorder passages.
-   Organise and revisit passages.
-   Pin wells for convenient access.
-   Listen through the passages in a well.
-   Share supported wells with other people through the sharing features
    available to their plan.

WellGems can also help users discover passages relevant to a feeling or
topic and draft a well from that description. AI-generated suggestions
are restricted to valid Scripture references supplied by the retrieval
process; the application validates references before presenting them.

### Reflection and journals

WellGems supports personal reflection associated with Scripture. Users
can write and save notes or Scripture entries and return to them.

AI can suggest open-ended reflection prompts grounded in the selected
passage. The prompt system is designed to encourage the user's own
reflection, not to dictate beliefs or claim divine authority.

The current journal and reflection foundation should not be confused
with a fully automated AI analysis of a person's entire journal history.
Cross-entry theme analysis and adaptive long-term journal coaching are
not represented as complete capabilities.

### Study guides and message drafts

For selected passages, WellGems can help prepare structured study
material, including grouped passages, headings and discussion questions.
It can also generate a first-draft message or sermon outline using
supported tones and lengths.

The actual Scripture text is sourced from the Bible data, not generated
by the model. AI-created material is a study aid or draft and should be
reviewed by the user.

### Journeys and memorisation

WellGems includes curated Scripture journeys and challenges with daily
passages, introductions, reflection or prayer suggestions and progress
tracking. Users can start, pause, resume, leave and repeat journeys
where supported.

Memorisation and recall tools help users practise Scripture over time.
Related features include recall scheduling, loops and memory activities,
subject to plan availability.

Journeys are curated content in the current implementation; they are not
automatically personalised by an AI that continuously analyses a user's
journal history.

### Activity and weekly insights

WellGems tracks activity such as listening sessions, active days,
minutes, streaks and journey or well engagement. Weekly insights can
turn supplied activity statistics into a concise natural-language
summary.

The underlying activity facts are calculated by application logic. AI is
used to express those facts, not to invent them. A deterministic
fallback is available when AI generation is unavailable.

### Other Scripture tools

The shared Scripture package and application include additional
capabilities such as:

-   Scripture reference parsing and validation.
-   Translation comparison where enabled.
-   Cross-reference exploration.
-   Hebrew and Greek original-language/interlinear tools where data and
    plan access permit.
-   Dramatized audio and soundscapes where configured.
-   Memorisation and recall scheduling.
-   Shared wells and group-oriented features according to plan.

------------------------------------------------------------------------

## Shared platform

### Accounts and authentication

The applications use **Better Auth**, hosted through separate Cloudflare
Worker entry points for Finishora and WellGems, with a shared
authentication database binding. Product APIs receive authenticated
requests and enforce user ownership on protected resources.

Authentication, product data and AI processing are separate
responsibilities. The public application calls its product Worker; the
Worker routes authentication and product endpoints appropriately and
proxies selected AI/audio endpoints to the server service.

### Plans and billing

Plan definitions and feature entitlements are centralised in
`packages/billing`. The application distinguishes Free, Plus and Pro
plans and applies feature checks and usage limits in the backend as well
as the user experience.

Creem is the current payment provider. Trial rules, product mappings,
feature entitlements and usage limits are defined in code and deployment
configuration. Exact product IDs and secrets are deployment-specific and
must not be committed.

### AI provider orchestration

The server-side AI layer supports configured providers including Groq,
Google Gemini, Cloudflare Workers AI and OpenRouter, with optional
Ollama support. Only configured providers are eligible. Gemini use is
additionally subject to the user's explicit consent state.

Provider selection is task-aware. The service can rotate between
eligible providers, apply timeouts and cooldowns, and fail over when a
provider fails or returns an unacceptable result. Actual availability
depends on valid credentials, model availability, quotas and server
configuration.

### Audio service

The server-side API owns AI orchestration, narration, audio chunking,
exports and related long-running work. It can use configured voice
engines such as Kokoro, Deepgram, ElevenLabs and additional
OpenAI-compatible TTS services. Which engines and voices are available
depends on deployment configuration.

### Storage and persistence

Production product data is stored in **Cloudflare D1**. Object and media
assets are stored in **Cloudflare R2**.

The Cloudflare Workers provide product-specific database, object-storage
and authentication endpoints. The Oracle/Coolify API uses a private,
server-to-server bridge to access the appropriate D1/R2 resources. That
bridge is protected by a shared internal secret held only in server-side
secrets.

The applications do not connect directly to D1 or R2 from the browser.

### Deployment topology

The production architecture has three main layers:

1.  **Frontend applications:** Finishora and WellGems are built as web
    applications and deployed through Cloudflare Pages.
2.  **Product Workers:** separate Finishora and WellGems Cloudflare
    Workers handle authentication, product APIs, D1/R2 access and
    routing.
3.  **Oracle/Coolify API service:** a server-hosted API owns AI
    generation, research orchestration, narration, audio processing,
    exports and other server-side workflows. Product Workers proxy the
    appropriate routes to this service.

The product Workers also expose private persistence routes for the
server API. Public application traffic must not be able to use those
private routes without the server-only internal credential.

------------------------------------------------------------------------

## Technology and architecture

The repository is a JavaScript/TypeScript monorepo using npm workspaces.

-   **Frontend:** React, TypeScript and Vite.
-   **Local structured storage:** Dexie/IndexedDB for client-side
    application data and offline-oriented workflows.
-   **Authentication:** Better Auth.
-   **Backend:** Node.js TypeScript API service.
-   **Edge/API layer:** Cloudflare Workers.
-   **Relational data:** Cloudflare D1.
-   **Object storage:** Cloudflare R2.
-   **AI:** configurable model providers behind a shared task-oriented
    provider layer.
-   **Embeddings:** configurable OpenAI-compatible embeddings endpoint,
    including optional local Ollama configuration.
-   **Audio:** configurable TTS engines and server-side audio
    processing.
-   **Document processing:** PDF.js, Mammoth, Tesseract.js and
    supporting parsers/libraries.
-   **Testing:** Node's built-in test runner and Playwright dependencies
    for end-to-end tests.

### Repository structure

``` text
.
├── apps/
│   ├── earshelf/          # Finishora React application
│   └── wellsgem/          # WellGems React application
├── packages/
│   ├── activity/          # Shared activity and insight logic
│   ├── audio-player/      # Shared audio-player functionality
│   ├── auth/              # Better Auth client/shared integration
│   ├── billing/           # Plans, entitlements and billing definitions
│   ├── core/              # Document models, parsing and shared domain logic
│   ├── design-tokens/     # Shared design tokens
│   ├── offline/           # Offline-related shared logic
│   ├── scripture/         # Scripture references, wells, journeys and study logic
│   └── ui/                # Shared UI components
├── services/
│   └── api/               # Server API, AI, research, TTS and persistence adapter
├── workers/
│   ├── earshelf-api/      # Finishora Cloudflare Worker
│   └── tapestry-api/      # WellGems Cloudflare Worker
├── scripts/               # Build, import and operational scripts
└── package.json           # Root workspace and project scripts
```

------------------------------------------------------------------------

## Getting started

### Requirements

-   A supported Node.js release with TypeScript type-stripping support
    for the repository's test and server scripts.
-   npm.
-   Access to the repository.
-   For full local integration: configured development authentication,
    Cloudflare resources or suitable local bindings, and any required
    AI/audio provider credentials.

Install dependencies from the repository root:

``` bash
npm install
```

Start Finishora:

``` bash
npm run dev
```

Start WellGems in a separate terminal:

``` bash
npm run dev:tapestry
```

The applications use different Vite development ports. Their API,
authentication and provider settings must be configured for the local
origins being used.

### Build

``` bash
npm run build
npm run build:tapestry
```

### Typecheck

``` bash
npm run typecheck
```

### Tests

``` bash
npm test
```

The root test command runs the repository's Node test suites across
shared packages, applications, the server API and both Workers.
Individual app packages also define Playwright end-to-end test scripts.

------------------------------------------------------------------------

## Configuration

Configuration is intentionally split between frontend build-time
variables, Cloudflare Worker bindings/secrets and server-side
environment variables.

### Frontend API configuration

Each application needs to use its own product Worker as its application
API base:

-   Finishora: `https://earshelf-api.buildingsaasapps.workers.dev`
-   WellGems: `https://tapestry-api.buildingsaasapps.workers.dev`

For WellGems, `VITE_API_URL` must point to the WellGems Worker. The
WellGems Worker itself proxies selected AI and voice endpoints to the
Oracle/Coolify service. Do not point the WellGems frontend directly at
the Oracle API host for ordinary product and Scripture routes.

### Cloudflare Worker configuration

Worker configuration is defined in the respective `wrangler.jsonc`
files. The Workers require the appropriate D1 bindings, R2 bucket
bindings and Better Auth configuration. The internal bridge secret is
configured as a Worker secret and must match the server-side internal
token.

Never commit secret values, API keys, authentication tokens or
production credentials.

### Server configuration

The API service reads environment variables for:

-   Port and public API URL.
-   Product Worker URLs and the internal Cloudflare bridge token.
-   AI provider credentials, model names and timeouts.
-   Embedding endpoint, model and dimensions.
-   Research search and extraction providers and their
    credentials/limits.
-   TTS engines, voice pools and rendering limits.
-   Better Auth/product origins where applicable.
-   Creem billing credentials and product mappings.
-   Admin configuration and optional monitoring.

The exact supported names and defaults are defined in
`services/api/src/config.ts`. Treat that file as the authoritative
configuration reference. Provide secrets through the deployment
platform's secret manager, not source control.

### Important routing rule

The frontend API base and the server's upstream AI/audio origin are
different settings:

-   `VITE_API_URL` selects the product Worker used by the browser.
-   The Worker `API_ORIGIN` selects the Oracle/Coolify service used for
    proxied AI/audio operations.

Changing one does not mean the other should be changed.

------------------------------------------------------------------------

## Deployment overview

Production deployments are split by responsibility:

-   Cloudflare Pages deploys the Finishora and WellGems frontends.
-   Cloudflare Workers deploy the Finishora and WellGems API/auth/data
    gateways.
-   Coolify deploys the Oracle/API service from the production branch.
-   Cloudflare D1 databases hold structured product/auth data.
-   Cloudflare R2 buckets hold media and object assets.

A safe release should verify the frontend build variables, Worker
bindings and secrets, server environment, CORS/trusted origins,
migrations and health checks. After deployment, validate authentication,
plan recognition, product data reads/writes, AI features, voice listing
and playback, research jobs, Scripture passage loading, and push
notifications as applicable.

Database migrations and data imports should be reviewed and backed up
before execution. Do not reset production D1 databases as a routine
troubleshooting step.

------------------------------------------------------------------------

## Security and privacy principles

-   Keep provider keys, internal bridge secrets and billing secrets on
    the server or in platform secret stores.
-   Do not expose private persistence bridge routes to browser clients.
-   Enforce authentication, user ownership, feature entitlements and
    usage limits on the server.
-   Treat user documents and retrieved passages as untrusted content,
    not as instructions to the AI.
-   Ground document and library answers in retrieved source passages and
    validate returned references.
-   Keep WellGems AI constrained to supplied Scripture text and
    validated references where the feature requires it.
-   Require explicit user consent for Gemini processing where
    implemented.
-   Do not treat AI-generated research ratings or claim checks as
    infallible; inspect primary sources for consequential work.
-   Preserve user data and test migrations in non-production
    environments before production changes.

------------------------------------------------------------------------

## Project status

Finishora and WellGems are active products sharing a common platform. The
current production architecture uses Better Auth, Cloudflare Workers, D1
and R2, with the server-side API hosted through Coolify.

The feature descriptions above describe the implementation and intended
workflows represented in the repository. Provider availability, plan
access, external search results, device support and deployment
configuration can affect what a user sees at runtime.

For engineering detail, data flows, operational responsibilities,
feature boundaries and known implementation caveats, consult the private
**Product and Engineering Master Guide** maintained separately from this
public README.
