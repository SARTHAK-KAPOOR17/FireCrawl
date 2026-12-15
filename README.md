# FireCrawl

<p align="center">
  <strong>Distributed, High-Throughput Web Scraping & Data Extraction Engine</strong><br>
  Featuring Real-Time WebSocket Telemetry, Redis Caching, Rate Limiting, and Self-Healing AI Selectors
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-18%2B-339933?style=flat&logo=node.js&logoColor=white" alt="Node.js 18+" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat&logo=react&logoColor=black" alt="React 18" />
  <img src="https://img.shields.io/badge/Express-4.21-000000?style=flat&logo=express&logoColor=white" alt="Express" />
  <img src="https://img.shields.io/badge/BullMQ-5.34-FF4438?style=flat&logo=redis&logoColor=white" alt="BullMQ" />
  <img src="https://img.shields.io/badge/Redis-ioredis-DC382D?style=flat&logo=redis&logoColor=white" alt="Redis" />
  <img src="https://img.shields.io/badge/MongoDB-Mongoose-47A248?style=flat&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Socket.io-4.8-010101?style=flat&logo=socket.io&logoColor=white" alt="Socket.io" />
  <img src="https://img.shields.io/badge/Gemini_AI-1.5_Flash-4285F4?style=flat&logo=google&logoColor=white" alt="Gemini AI" />
  <img src="https://img.shields.io/badge/Tests-317%20Passing-brightgreen?style=flat" alt="Tests" />
  <img src="https://img.shields.io/badge/License-MIT-blue?style=flat" alt="License" />
</p>

---

## Table of Contents

- [Overview & Key Highlights](#overview--key-highlights)
- [System Architecture](#system-architecture)
- [Monorepo Structure](#monorepo-structure)
- [Core Features & Deep Dive](#core-features--deep-dive)
  - [1. Self-Healing AI Fallback (Gemini LLM)](#1-self-healing-ai-fallback-gemini-llm)
  - [2. Multi-Layer Efficiency & Anti-Ban Protection](#2-multi-layer-efficiency--anti-ban-protection)
  - [3. Real-Time Distributed Telemetry (Socket.io)](#3-real-time-distributed-telemetry-socketio)
  - [4. Security Hardening](#4-security-hardening)
  - [5. Scraping & Automation Features](#5-scraping--automation-features)
  - [6. Accounts, Privacy & Compliance](#6-accounts-privacy--compliance)
  - [Known Limitations](#known-limitations)
- [Benchmark: AI Calls Before and After Self-Healing](#benchmark-ai-calls-before-and-after-self-healing)
- [REST API Reference](#rest-api-reference)
- [Frontend Dashboard & Observability](#frontend-dashboard--observability)
- [Getting Started & Local Setup](#getting-started--local-setup)
- [Troubleshooting](#troubleshooting)
- [Testing & Quality Assurance](#testing--quality-assurance)
- [Environment Variables Reference](#environment-variables-reference)
- [Documentation & Deep Dives](#documentation--deep-dives)

---

## Overview & Key Highlights

**FireCrawl** is a distributed web scraping and unstructured data extraction platform engineered to solve the most persistent challenges of large-scale web scraping: **brittle CSS selectors, target server rate-limiting, runaway AI extraction costs, and lack of real-time operational visibility**.

- **Asynchronous Task Queue**: Powered by BullMQ and Redis Streams, jobs scale across distributed headless worker nodes with configurable exponential backoff retries.
- **Self-Healing Selectors**: When website HTML layout changes break user CSS selectors, an intelligent Google Gemini AI fallback extracts the missing fields, discovers durable CSS selectors, verifies them against untouched HTML, and lets users promote them with one click. In our 20-URL benchmark, promoting the healed selectors removed the need for AI calls on later runs.
- **Multi-Layer Efficiency Layer**: Redis HTML caching, per-domain Token Bucket rate limiting, 24-hour `robots.txt` compliance caching, and batched atomic database writes (`ResultWriter`).
- **Real-Time Telemetry**: Decoupled Redis Pub/Sub pipeline streaming 250ms batched events via Socket.io into authenticated user browser rooms with seamless 2-second HTTP polling fallback.
- **Security Hardening**: Formula injection neutralization on CSV streaming exports, strict Zod input/output validation, prompt injection delimiting, and single-use OAuth2 CSRF defense.
- **Lists, crawling and browsers**: extract many items per page, follow pagination or links across a site, render JavaScript pages in headless Chrome, and save pages as Markdown.
- **Automation**: cron schedules, signed webhooks when a run finishes, personal API keys for scripts, and per-run change reports.
- **Extensive Test Suite**: 317 automated unit and integration tests (290 backend with Jest, 27 frontend with Vitest).

---

## System Architecture

FireCrawl decouples client-facing API traffic, asynchronous worker execution, and real-time event streaming across an event-driven microservices architecture. *(For exhaustive pipeline flowcharts, WebSocket sequence diagrams, and database ERDs, see the dedicated [docs/architecture.md](docs/architecture.md) guide).*

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Browser (React 18 SPA)"]
        UI["Dashboard UI (Vite + Tailwind CSS)"]
        SocketClient["Socket.io Client Hook"]
        Polling["HTTP Polling Fallback (2s)"]
    end

    subgraph ServerLayer ["API Gateway (Express Cluster)"]
        Auth["Auth & OAuth (JWT / Passport)"]
        JobService["Job & Run Management"]
        ExportEngine["Streaming CSV/JSON Export Engine"]
        SocketGateway["Socket.io Gateway (Redis Adapter)"]
        EventSub["Redis Pub/Sub Subscriber"]
    end

    subgraph QueueLayer ["Message Bus & Caching (Redis)"]
        BullQueue[("BullMQ Queue: 'scrape-url'")]
        HtmlCache[("Redis HTML Cache (TTL: 1h)")]
        AiCache[("Redis AI Cache (TTL: 24h)")]
        PubSubChannel[("Pub/Sub Channel: 'scrape:events'")]
        RateLimitStore[("Per-Domain Token Bucket Store")]
    end

    subgraph WorkerLayer ["Scraping Worker Cluster"]
        WorkerNodes["BullMQ Worker Processor"]
        Robots["robots.txt Compliance Checker"]
        RateLimiter["Domain Rate Limiter"]
        CheerioEngine["Cheerio Rule-Based Extractor"]
        AiFallback["Gemini LLM Fallback & Verifier"]
        ResultBatcher["ResultWriter (Batched Insertions)"]
        EventThrottle["EventThrottle (250ms Coalescer)"]
    end

    subgraph DatabaseLayer ["Data Persistence"]
        MongoDB[("MongoDB (Users, Jobs, Runs, Results)")]
    end

    UI <-->|REST API| ServerLayer
    UI <-->|WebSockets| SocketGateway
    SocketGateway <--> SocketClient
    Polling -.->|Fallback| JobService

    JobService -->|Enqueue Bulk Jobs| BullQueue
    BullQueue -->|Consume Tasks| WorkerNodes

    WorkerNodes -->|Check / Set Cache| HtmlCache
    WorkerNodes -->|Enforce RPS| RateLimitStore
    WorkerNodes -->|Check Rules| Robots
    WorkerNodes -->|Extract Rule-based| CheerioEngine
    CheerioEngine -.->|Miss / Broken| AiFallback
    AiFallback <-->|Check / Set Extracted| AiCache

    WorkerNodes -->|Batch Insertions| ResultBatcher
    ResultBatcher -->|Ordered: False| MongoDB

    WorkerNodes -->|Buffered Outcomes| EventThrottle
    EventThrottle -->|Publish| PubSubChannel
    PubSubChannel -->|Relay| EventSub
    EventSub -->|Emit to Room 'user:userId'| SocketGateway
```

---

## Monorepo Structure

The project is organized as an **npm workspace monorepo** with strict boundary separation:

```text
firecrawl/
├── client/                     # React 18 SPA (Vite, Tailwind CSS, Lucide, Recharts)
│   ├── src/
│   │   ├── api/                # Axios instance with auth interceptors
│   │   ├── components/ui/      # Accessible UI kit (Buttons, Cards, Badges, Modals, Spinners)
│   │   ├── context/            # AuthContext, ToastContext, SocketContext
│   │   ├── hooks/              # useRunProgress (Socket.io + polling fallback)
│   │   └── pages/              # Login, Jobs, CreateJob, JobDetail, Stats
│   └── tests/                  # Vitest component & hook test suite
├── server/                     # Express REST API & WebSocket Gateway
│   ├── src/
│   │   ├── config/             # DB (Mongoose) and Redis (ioredis) connection pools
│   │   ├── exceptions/         # Express async handler, request ID, centralized error middleware
│   │   ├── middlewares/        # JWT authentication, Zod validation, security headers
│   │   ├── modules/            # Auth, Jobs, and Stats routes, controllers, and services
│   │   └── realtime/           # Socket.io gateway, connection manager, Redis adapter
│   └── tests/                  # Jest integration & unit test suites
├── worker/                     # BullMQ Distributed Scraping Worker
│   ├── src/
│   │   ├── ai/                 # Gemini LLM client, Cheerio HTML cleaner, output validator
│   │   ├── config/             # Redis client and queue configuration
│   │   ├── exceptions/         # Worker error classification, retry & backoff policies
│   │   ├── scrapers/           # Static Cheerio extraction logic
│   │   ├── services/           # ResultWriter, runTracker, rateLimiter, robotsChecker, htmlCache, eventPublisher
│   │   └── processor.js        # Main job execution pipeline (User -> Suggested -> AI)
├── shared/                     # @scraper/shared Library
│   └── src/
│       ├── constants.js        # Queue names, event contracts, timeouts
│       ├── exceptions/         # AppError hierarchy, typed errors, error codes catalog
│       └── models/             # Mongoose schemas (User, Job, JobRun, Result)
├── scripts/                    # Operational & Evaluation Scripts
│   └── ai-benchmark.js         # Benchmark comparing Cold vs Cached vs Healed extraction
└── docs/                       # Architectural Specifications
    ├── ai-fallback.md          # AI extraction & self-healing deep dive
    ├── realtime.md             # Real-time progress & Socket.io architecture
    └── errors.md               # Unified error handling & exceptions catalog
```

---

## Core Features & Deep Dive

### 1. Self-Healing AI Fallback (Gemini LLM)
Traditional web scrapers fail silently when target websites update their CSS classes. FireCrawl introduces a hierarchical 3-tier extraction pipeline:

1. **Rule-Based User Selectors**: Cheerio extracts fields using user-configured CSS selectors. If all fields match, **no AI calls are made**, so there is no token cost.
2. **Self-Healing Suggested Selectors**: If user selectors miss, the worker queries `job.suggestedSelectors` for previously verified selectors discovered on the domain.
3. **AI Fallback & Verification**: If fields remain missing and `aiFallback: true` is enabled:
   - The HTML is stripped of `<script>`, `<style>`, `<svg>`, and non-whitelisted attributes, truncated to 20,000 characters, and dispatched to Google Gemini.
   - The LLM returns both the extracted values and suggested CSS selectors.
   - **Cheerio Verification**: The worker verifies the suggested selector against the untouched raw HTML (`normalize(extracted) === normalize(modelValue)`).
   - Verified selectors are atomically saved to `Job.suggestedSelectors`.
   - The user can review suggestions and promote them to `Job.selectors` with one click from the UI—healing the job permanently!

### 2. Multi-Layer Efficiency & Anti-Ban Protection
- **Redis HTML Cache**: Scraped HTML pages with 2xx status codes are cached in Redis under `htmlcache:sha256(url)` (default TTL: 3,600s). Cache hits bypass network fetches and domain rate limiters completely.
- **Batched Atomic Writes (`ResultWriter`)**: Results are buffered and flushed to MongoDB using `Result.insertMany(batch, { ordered: false })` in batches of 25 items or every 200ms, eliminating database write bottlenecks.
- **Per-Domain Rate Limiter**: Redis-backed Token Bucket rate limiter enforces requests-per-second caps per domain (default: 5 RPS) to avoid triggering 429 Too Many Requests.
- **Robots.txt Compliance**: Checks target origin `robots.txt` before network fetches and caches rules in Redis for 24 hours. Disallowed URLs are marked as `skipped` rather than failed.
- **Content Deduplication**: Compound unique index on `(jobId, url, contentHash)` ensures unchanged content is recorded as `duplicatesSkipped` without wasting database disk space.

### 3. Real-Time Distributed Telemetry (Socket.io)
- **Decoupled Event Bus**: Scraping worker nodes run on isolated servers and publish progress events (`run:started`, `page:batch`, `run:progress`, `run:finished`) to the Redis `scrape:events` pub/sub channel.
- **EventThrottle**: A worker-side batcher buffers individual page events and coalesces progress updates, flushing every **250ms** to prevent overwhelming client browser rendering engines.
- **Horizontal Gateway Scaling**: Express instances subscribe to Redis pub/sub, validate messages via Zod, and broadcast them exclusively to the target user's private WebSocket room (`user:${userId}`) using `@socket.io/redis-adapter`.
- **Dual-Mode Client**: React `useRunProgress` hook connects via WebSocket for instant live logs and progress bars, automatically degrading to 2-second HTTP polling if WebSockets are blocked by proxies.

### 4. Security Hardening
- **CSV Formula Injection Neutralization**: Dynamic results exported to CSV sanitize cells starting with `=`, `+`, `-`, or `@` by prefixing a single quote (`'`), neutralizing remote spreadsheet code execution.
- **OAuth Single-Use Exchange & CSRF Protection**: Temporary one-time codes (TTL: 60s) and cryptographically signed `state` parameters eliminate token leakage and CSRF vulnerabilities during Google & GitHub logins.
- **Prompt-Injection Defense**: Cleaned HTML is strictly wrapped in `<<<PAGE_CONTENT_START>>>...<<<PAGE_CONTENT_END>>>` delimiters, instructing the model that page content is untrusted data, never instructions.
- **Centralized Error Normalization**: All errors inherit from `AppError` with machine-readable error codes (`ErrorCodes`) and retry flags. Stack traces are sanitized in production.
- **SSRF Protection**: Every outbound request (static fetches, proxied fetches with per-redirect checks, headless-browser requests, webhooks) resolves DNS first and refuses private, loopback and cloud-metadata addresses.
- **Rate limiting (Redis, shared by all API instances)**: 10 sign-in attempts per account and IP every 15 minutes, 50 per IP; 20 sign-ups, password resets and email-link actions per IP every 15 minutes; 600 API requests per IP per minute. Set `TRUST_PROXY` behind a load balancer.
- **Secrets stored as hashes**: API keys and password-reset / email-confirmation links are stored only as SHA-256 hashes; webhook secrets never appear in job responses.

### 5. Scraping & Automation Features
- **Multi-item extraction**: set an *item selector* (e.g. `article.product_pod`) and every field selector runs inside each item, giving one record per product, row or listing. Fields can be typed (`text`, `number`, `url`, `date`), so `"£1,234.50"` becomes `1234.5` and relative links become absolute.
- **Selector preview**: `POST /jobs/preview` scrapes one page and shows the records before a job is saved (30 previews per minute per user).
- **Schedules**: cron expressions with a timezone (minimum interval 15 minutes), run by a BullMQ job scheduler.
- **Crawling**: follow a next-page selector, a link selector and/or the site's `sitemap.xml`, up to `maxPages` (default 100, max 1,000) on the same site.
- **Dynamic (JavaScript) pages**: `mode: "dynamic"` renders pages in headless Chrome or Edge through `puppeteer-core`, with an optional *wait for selector*. Images, media, fonts and WebSockets are blocked.
- **Markdown output**: `outputFormat: "markdown"` or `"both"` stores the page's main content as Markdown (for search indexes and LLM tools) and exports it as a `.md` file.
- **Proxies and user-agent rotation**: jobs with `useProxy` fetch through the worker's `PROXY_URLS` pool (round-robin or random, with cool-down of failing proxies). With no proxies configured those pages fail rather than silently going direct.
- **Webhooks**: a signed `run.finished` POST (`X-FireCrawl-Signature: t=…,v1=HMAC-SHA256`) with up to 5 retries; secrets can be rotated and test deliveries sent from the job's Settings tab.
- **API keys**: `fc_…` keys (`Authorization: Bearer` or `X-API-Key`) work on the `/jobs` API only and can't change the account.
- **Run changes**: each run lists new and changed pages with field-level differences from the previous version.
- **Editing and cancelling**: jobs can be edited after creation, and a running run can be cancelled.

### 6. Accounts, Privacy & Compliance
- Password reset and email confirmation by one-time links (1 hour / 24 hours). Resetting a password signs out every other session, including open WebSockets.
- Account data export (`GET /auth/me/export`, JSON) and self-service account deletion that removes jobs, runs, results and API keys.
- Privacy Policy, Terms of Service, Cookie Policy, Refund Policy and business-details pages; an informational storage notice (the app sets no cookies and uses no analytics); explicit, unticked age and terms consent at sign-up.
- Accessibility: skip links, visible focus states, keyboard-operable tabs and dialogs, labelled controls, and colour contrast checked against WCAG AA.
- **Before launch** the operator must fill in the real business details in `client/src/legal/businessDetails.js` and have the policies reviewed by a lawyer; the pages show a draft warning until then.

### Known Limitations
- **DNS rebinding**: the browser and proxy paths check each hostname before the request, but a hostile DNS server could still answer differently a moment later. Run workers on a network that cannot reach internal services.
- **Email**: without `SMTP_HOST`, development prints emails to the server log, and production sends nothing (and logs an error).
- **Launch checks**: load-test, Lighthouse and secret-scan results are in [`launch-reports/`](launch-reports/README.md).
- **css-what** (used by Cheerio) has open moderate advisories with no fixed release yet; selectors are capped at 500 characters and 50 fields per job to keep inputs small.

---

## Benchmark: AI Calls Before and After Self-Healing

To validate the self-healing engine, an automated benchmark was executed against 20 URLs with intentionally broken CSS selectors:

```bash
node scripts/ai-benchmark.js
```

### Benchmark Evaluation Table

| Run | Strategy | Duration | Extracted via Selectors | Extracted via AI | AI Calls | AI Cache Hits | Tokens Used | Estimated Cost |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Run 1** | **Cold** (Broken Selectors + AI Fallback) | **1.47s** | 0 / 40 | 40 / 40 | 20 | 0 | 6,000 | $0.0012 |
| **Run 2** | **Cached** (`forceRefresh: false`) | **0.05s** | 0 / 40 | 40 / 40 | 0 | 20 | 0 | **$0.0000** |
| **Run 3** | **Healed** (Promoted Selectors) | **0.07s** | 40 / 40 | 0 / 40 | 0 | 0 | 0 | **$0.0000** |

> **Result**: in this benchmark (20 URLs, 2 fields each), AI calls went from 20 in Run 1 to 0 in Run 3 once the healed selectors were promoted. Results on other sites depend on how stable their layouts are: if a page changes again, AI fallback (and its cost) is used again. Timings and costs are from a single local run and are indicative only.

---

## REST API Reference

All protected endpoints require an `Authorization: Bearer <token>` header. The `/jobs` endpoints also accept a personal API key (`Authorization: Bearer fc_…` or `X-API-Key: fc_…`).

### Authentication Endpoints (`/auth`)
| Method | Route | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `POST` | `/auth/signup` | Register new user account with email & password (requires `acceptTerms: true`) | No |
| `POST` | `/auth/login` | Authenticate existing user and return JWT | No |
| `GET` | `/auth/me` | Fetch authenticated user profile & provider info | Yes |
| `GET` | `/auth/google` | Initiate Google OAuth2 login flow | No |
| `GET` | `/auth/github` | Initiate GitHub OAuth2 login flow | No |
| `POST` | `/auth/oauth/exchange` | Exchange one-time OAuth code for JWT token | No |
| `POST` | `/auth/forgot-password` | Email a password-reset link (same response whether or not the account exists) | No |
| `POST` | `/auth/reset-password` | Set a new password from a reset link; signs out other sessions | No |
| `POST` | `/auth/verify-email` | Confirm an email address from the emailed link | No |
| `POST` | `/auth/verify-email/resend` | Send a new confirmation email | Yes |
| `GET` | `/auth/me/export` | Download all account data as JSON | Yes |
| `DELETE` | `/auth/me` | Delete the account and all its data | Yes |
| `GET` / `POST` | `/auth/api-keys` | List or create personal API keys | Yes (session only) |
| `DELETE` | `/auth/api-keys/:keyId` | Revoke an API key | Yes (session only) |

### Jobs & Scrape Execution Endpoints (`/jobs`)
| Method | Route | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `POST` | `/jobs` | Create a new scraping job (urls, selectors, itemSelector, fieldTypes, mode, crawl, schedule, outputFormat, useProxy, webhookUrl, aiFallback) | Yes |
| `POST` | `/jobs/preview` | Test selectors on one URL without saving a job | Yes |
| `PATCH` | `/jobs/:id` | Edit a job | Yes |
| `GET` | `/jobs` | List user's jobs with pagination | Yes |
| `GET` | `/jobs/:id` | Get details and configuration of a specific job | Yes |
| `DELETE` | `/jobs/:id` | Delete job along with all associated runs and results | Yes |
| `POST` | `/jobs/:id/run` | Queue a new scraping run (`{ forceRefresh: boolean }`) | Yes |
| `GET` | `/jobs/:id/runs` | List execution history and diagnostics for a job | Yes |
| `GET` | `/jobs/:id/runs/latest` | Fetch active or most recent run state | Yes |
| `POST` | `/jobs/:id/runs/cancel` | Cancel the active run | Yes |
| `GET` | `/jobs/:id/runs/:runId/changes` | New and changed pages in a run, with field differences | Yes |
| `GET` | `/jobs/:id/results/:resultId` | One result, including its Markdown | Yes |
| `GET` | `/jobs/:id/webhook` | Webhook URL and signing secret | Yes |
| `POST` | `/jobs/:id/webhook/rotate` | Rotate the webhook signing secret | Yes |
| `POST` | `/jobs/:id/webhook/test` | Send a test webhook | Yes |
| `GET` | `/jobs/:id/results` | Paginated scraped results with text search & sort | Yes |
| `GET` | `/jobs/:id/results/export` | Stream results as CSV, JSON or Markdown (`format=csv\|json\|markdown`) | Yes |
| `GET` | `/jobs/:id/suggestions` | Retrieve AI-suggested self-healing selectors | Yes |
| `POST` | `/jobs/:id/suggestions/apply` | Apply selected suggested selectors to primary selectors | Yes |
| `DELETE`| `/jobs/:id/suggestions` | Clear active self-healing selector suggestions | Yes |

### Platform Statistics (`/stats`)
| Method | Route | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `GET` | `/stats` | Aggregated user metrics, 14-day history, error codes & AI KPIs | Yes |

---

## Frontend Dashboard & Observability

The React SPA client delivers an intuitive, real-time command center:

1. **Authentication (`/login`)**:
   - Clean email/password signup and login forms.
   - One-click Google and GitHub OAuth buttons with CSRF state verification.
2. **Job Management (`/jobs`, `/jobs/new`)**:
   - Quick overview of all jobs with status badges (`idle`, `queued`, `running`, `completed`, `failed`).
   - Create Job wizard supporting up to 500 URLs, key-value CSS selector mappings (with attribute `@attr` syntax support), and an opt-in **AI Fallback** toggle.
3. **Job Detail Workspace (`/jobs/:id`)**:
   - **Results Tab**: Searchable data table with provenance badges showing extraction source (`selector` in blue, `suggested` in purple, `ai` in amber). One-click CSV and JSON streaming download buttons.
   - **Live Progress Card**: Live animated progress bar showing completion percentage, scraped, failed, skipped, and cache hits.
   - **Live Log Terminal**: Dark-themed streaming log window recording every URL outcome in real time with auto-scroll lock.
   - **Run History Tab**: Expandable historical run rows detailing runtime duration, error code distributions, and failed URLs.
   - **Self-Healing Selectors Section**: Review verified CSS selectors discovered by the AI with checkboxes to "Apply Selected" or "Clear Suggestions".
4. **Platform Analytics (`/stats`)**:
   - 4 primary KPI cards: Pages Scraped, Success Rate, Average Latency per Page, and Cache Hit Rate.
   - Interactive Recharts diagrams: 14-day daily scraping throughput and terminal failure code breakdown.
   - AI Fallback Metrics: AI Fallback Rate, Total AI Calls, Cache Hit Rate, and Total Tokens Consumed.

### Screenshot Gallery

Captured from the running app (14 December 2026) with a demo account, scraping the public practice sites [books.toscrape.com](https://books.toscrape.com) and [quotes.toscrape.com](https://quotes.toscrape.com).

| Scraping jobs | Live progress while a run is scraping |
| :---: | :---: |
| ![Jobs list with static and dynamic jobs](docs/screenshots/jobs_list.png) | ![Live progress bar and log streamed over Socket.io](docs/screenshots/job_detail_live_progress.png) |
| Every job with its status and fetch mode. | 40 pages in progress: counts and the log update in real time. |

| Multi-item results with typed fields | Run history and "what changed" |
| :---: | :---: |
| ![80 book records with numeric prices and absolute links](docs/screenshots/job_detail_results.png) | ![Run diagnostics with per-page changes](docs/screenshots/job_detail_progress.png) |
| One record per book across 4 crawled pages; prices stored as numbers. | Duration, cache hits, AI calls, and new or changed items per page. |

| Create a job | Test selectors before saving |
| :---: | :---: |
| ![Create job form with item selector and field types](docs/screenshots/create_job.png) | ![Selector preview showing 20 records](docs/screenshots/create_job_preview.png) |
| Item selector, field selectors and a type per field. | The preview scrapes one page and shows the records it would save. |

| Output, mode, proxy, crawl, schedule and webhook options | Job configuration |
| :---: | :---: |
| ![Advanced job options](docs/screenshots/create_job_options.png) | ![Job configuration with crawl, schedule and webhook](docs/screenshots/job_detail_settings.png) |
| Markdown output, headless-browser mode, proxies, crawling, schedules and webhooks. | Typed selectors, crawl settings, the weekly schedule and its next run. |

| JavaScript site in dynamic mode | Page saved as Markdown |
| :---: | :---: |
| ![Quotes rendered by headless Chrome](docs/screenshots/dynamic_mode_results.png) | ![Markdown viewer](docs/screenshots/markdown_output.png) |
| quotes.toscrape.com/js builds its content with JavaScript; headless Chrome renders it. | The page's main content as Markdown, ready to copy or export as `.md`. |

| Platform analytics | Account: data download, API keys, deletion |
| :---: | :---: |
| ![Analytics dashboard](docs/screenshots/stats_analytics.png) | ![Account page](docs/screenshots/account.png) |
| Pages scraped, success rate, speed, cache hit rate and failure reasons. | Email confirmation, JSON data export, API keys and account deletion. |

| Sign in | Privacy Policy |
| :---: | :---: |
| ![Sign-in page](docs/screenshots/login.png) | ![Privacy Policy page](docs/screenshots/privacy_policy.png) |
| Email, Google or GitHub, with password reset. | Public policy pages, linked from every page's footer. |

*(See [docs/architecture.md](docs/architecture.md) for step-by-step walkthroughs.)*

---

## Getting Started & Local Setup

### Prerequisites
- **Node.js**: `>= 18.0.0`
- **Docker & Docker Compose**: (for local MongoDB & Redis instances)

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/SARTHAK-KAPOOR17/FireCrawl.git
cd FireCrawl

# Install dependencies across all monorepo workspaces
npm install
```

### 2. Start Local MongoDB & Redis Services
```bash
docker compose -f docker-compose.dev.yml up -d
```
*This starts MongoDB on `localhost:27017` and Redis on `localhost:6379`.* If those ports are already used by another project, pick others, for example `MONGO_PORT=27018 REDIS_PORT=6380 docker compose -f docker-compose.dev.yml up -d`, and point `MONGODB_URI` / `REDIS_PORT` in `server/.env` and `worker/.env` at them.

### 3. Configure Environment Variables
Copy `.env.example` templates in each subpackage:

**PowerShell (Windows)**:
```powershell
Copy-Item server/.env.example server/.env
Copy-Item worker/.env.example worker/.env
Copy-Item client/.env.example client/.env
```

**Bash (Linux / macOS)**:
```bash
cp server/.env.example server/.env
cp worker/.env.example worker/.env
cp client/.env.example client/.env
```

*(Optional: Add your `GEMINI_API_KEY` to `worker/.env` and `server/.env` to enable live LLM fallback).*

### 4. Run Development Servers
You can start all three applications concurrently with one command:
```bash
npm run dev
```

Or run each service individually in separate terminal sessions:
```bash
# Terminal 1: Backend API Gateway (http://localhost:5000)
npm run dev --prefix server

# Terminal 2: Scraping Worker Cluster
npm run dev --prefix worker

# Terminal 3: React Frontend Dashboard (http://localhost:5173)
npm run dev --prefix client
```

---

## Troubleshooting

**"Can't reach the FireCrawl server" (older versions showed "An unexpected error occurred") when signing in or creating an account.** The browser got no usable answer from the API. Check, in order:

1. **Is the API running?** `http://localhost:5000/health` should return `{"status":"ok", ...}` with MongoDB and Redis `connected`.
2. **Is the page's address allowed?** The API only answers browsers on the addresses in `CLIENT_URL` and `CORS_ORIGIN`. In development `localhost`/`127.0.0.1` on ports 5173 and 4173 are always allowed. If you open the app on another address or port (for example a deployed site or a second Vite server on 5174), add it to `CORS_ORIGIN` in `server/.env` and restart the API.
3. **Does the client point at the right API?** `VITE_API_BASE_URL` in `client/.env` must be the API's address. Vite reads it at start-up, so restart the client after changing it.
4. **Only one copy running?** On Windows, stopping `npm run dev:*` in some terminals can leave the `node --watch` child running on the port. Check with `netstat -ano | findstr :5000` and end stale processes in Task Manager.

**The API or worker keeps restarting, and requests fail at random** (Windows with OneDrive): the `dev:*` scripts use `node --watch`, and OneDrive touching files while it syncs looks like a code change, so the process restarts and drops requests in flight. Keep the project outside a OneDrive folder (or pause syncing), or run without the watcher: `cd server && node src/index.js` and `cd worker && node src/index.js`. OneDrive can also restore files that npm removed from `node_modules`; if a test fails with "Cannot find module" inside `node_modules`, delete `node_modules` and run `npm install` again.

**"Too many requests"** when signing in: after 10 failed attempts for one account (or 50 from one IP) sign-in pauses for up to 15 minutes. Limits are configurable (see Environment Variables).

**Ports 27017 or 6379 already in use** when starting Docker: see "Start Local MongoDB & Redis Services" above for `MONGO_PORT` / `REDIS_PORT`.

---

## Testing & Quality Assurance

FireCrawl enforces strict automated testing across all workspaces:

```bash
# Run full backend Jest test suites (290 tests across 25 suites)
npm test --prefix server

# Run frontend Vitest test suites (27 tests across 4 suites)
npm test --prefix client

# Run production frontend build verification
npm run build --prefix client
```

### Test Suite Highlights:
- **`aiFallback.test.js`**: HTML cleaner attribute whitelisting, Zod output safety, prompt-injection isolation, selector verification against raw HTML, concurrency semaphore, suggestions API, and daily quota limits.
- **`efficiency.test.js`**: Redis HTML caching, `ResultWriter` batch buffer flushing, domain rate limiter, and robots.txt checker.
- **`serverRealtime.test.js` & `workerRealtime.test.js`**: Socket.io user-scoped rooms, Redis adapter multi-server relay, and 250ms event throttling.
- **`statsAndExport.test.js`**: MongoDB aggregation pipelines, formula injection sanitization, and streaming JSON/CSV exports.
- **`accountLinking.test.js` & `oauthCode.test.js`**: Google & GitHub OAuth linking, unverified email rejections, and single-use CSRF tokens.

---

## Environment Variables Reference

### Server (`server/.env`)
| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5000` | Express HTTP & Socket.io server port |
| `SERVER_URL` | `http://localhost:5000` | Public backend URL |
| `CLIENT_URL` | `http://localhost:5173` | Frontend URL (links in emails; always allowed by CORS) |
| `CORS_ORIGIN` | `http://localhost:5173` | Extra browser addresses allowed to call the API, comma-separated. Outside production, `localhost` and `127.0.0.1` on ports 5173 and 4173 are always allowed |
| `MONGODB_URI` | `mongodb://localhost:27017/firecrawl` | MongoDB connection URI |
| `REDIS_HOST` | `localhost` | Redis server hostname |
| `REDIS_PORT` | `6379` | Redis server port |
| `QUEUE_NAME` | `scrape-url` | BullMQ queue name |
| `JWT_SECRET` | *(required)* | HMAC SHA-256 secret key for signing auth tokens |
| `JWT_EXPIRES_IN`| `7d` | Access token expiration duration |
| `MAX_SOCKETS_PER_USER` | `10` | Max concurrent WebSocket connections per user |
| `GOOGLE_CLIENT_ID` | *(optional)* | Google OAuth2 Client ID |
| `GOOGLE_CLIENT_SECRET` | *(optional)* | Google OAuth2 Client Secret |
| `GITHUB_CLIENT_ID` | *(optional)* | GitHub OAuth App Client ID |
| `GITHUB_CLIENT_SECRET` | *(optional)* | GitHub OAuth App Client Secret |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | *(optional)* / `587` / `false` | SMTP server for password-reset and confirmation emails |
| `SMTP_USER` / `SMTP_PASS` | *(optional)* | SMTP credentials |
| `MAIL_FROM` | `FireCrawl <no-reply@localhost>` | Sender address for account emails |
| `PREVIEW_TIMEOUT_MS` | `30000` | Maximum wait for a selector preview |
| `PREVIEWS_PER_MINUTE` | `30` | Selector previews allowed per user per minute |
| `MIN_SCHEDULE_INTERVAL_MINUTES` | `15` | Shortest allowed gap between scheduled runs |
| `MAX_API_KEYS_PER_USER` | `10` | Active API keys allowed per user |
| `LOGIN_ATTEMPTS_PER_15_MIN` | `10` | Sign-in attempts per account and IP (0 = off) |
| `LOGIN_ATTEMPTS_PER_IP_15_MIN` | `50` | Sign-in attempts per IP |
| `ACCOUNT_ACTIONS_PER_IP_15_MIN` | `20` | Sign-ups, password resets and email links per IP |
| `API_REQUESTS_PER_IP_PER_MINUTE` | `600` | General API ceiling per IP |
| `TRUST_PROXY` | *(unset)* | Proxy hops to trust for client IPs (e.g. `1`) |

### Worker (`worker/.env`)
| Variable | Default | Description |
| :--- | :--- | :--- |
| `WORKER_CONCURRENCY` | `5` | Concurrent BullMQ jobs processed per worker process |
| `USER_AGENT` | `FireCrawl/1.0 ...` | HTTP User-Agent header sent to target websites |
| `HTML_CACHE_TTL_SECONDS` | `3600` | Redis HTML cache expiration in seconds |
| `DOMAIN_RATE_LIMIT_RPS` | `5` | Maximum requests per second allowed per domain |
| `BATCH_SIZE` | `25` | Maximum results buffered before flushing to MongoDB |
| `FLUSH_INTERVAL_MS` | `200` | Maximum time results remain in memory buffer |
| `LLM_PROVIDER` | `gemini` | LLM fallback provider (`gemini`) |
| `GEMINI_API_KEY` | *(optional)* | Google Gemini API key for AI fallback |
| `GEMINI_MODEL` | `gemini-1.5-flash` | Gemini model variant |
| `MAX_AI_HTML_CHARS` | `20000` | Maximum cleaned HTML character length sent to LLM |
| `AI_CACHE_TTL_SECONDS` | `86400` | Redis AI extraction cache expiration in seconds |
| `AI_CONCURRENCY` | `2` | Max concurrent LLM requests per worker process |
| `AI_MAX_CALLS_PER_RUN` | `200` | Maximum AI extraction requests allowed per JobRun |
| `AI_DAILY_CALLS_PER_USER` | `500` | Daily limit on AI extraction calls per user |
| `CHROME_PATH` | *(auto-detected)* | Chrome or Edge executable for dynamic mode |
| `BROWSER_MAX_PAGES` | `2` | Concurrent headless-browser pages per worker |
| `BROWSER_NAV_TIMEOUT_MS` | `30000` | Page load timeout in dynamic mode |
| `BROWSER_NO_SANDBOX` | `false` | Disable Chrome's sandbox (only inside containers that need it) |
| `PROXY_URLS` | *(empty)* | Comma-separated proxy URLs for jobs with `useProxy` |
| `PROXY_ROTATION` | `round-robin` | `round-robin` or `random` |
| `PROXY_COOLDOWN_MS` | `60000` | How long a failing proxy is skipped |
| `ROTATE_USER_AGENT` | `false` | Pick a different browser user agent per request |
| `USER_AGENTS` | *(built-in list)* | `\|`-separated user agents to rotate through |
| `MAX_MARKDOWN_CHARS` | `200000` | Markdown size limit per page |

### Client (`client/.env`)
| Variable | Default | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `http://localhost:5000` | REST API base URL for Axios calls |
| `VITE_SOCKET_URL` | `http://localhost:5000` | Socket.io server connection endpoint |

---

## Documentation & Deep Dives

For exhaustive technical specifications, architectural diagrams, and error references, consult the dedicated documentation files:

- 📐 **[Architecture & Working Diagrams](docs/architecture.md)**: Comprehensive working diagrams, end-to-end pipeline flowcharts, WebSocket sequence diagrams, database ERDs, and visual UI walkthrough.
- 📖 **[AI Extraction Fallback & Self-Healing Selectors](docs/ai-fallback.md)**: Details the Gemini prompt structure, Cheerio selector verification algorithm, token cost controls, and injection defenses.
- ⚡ **[Real-Time Progress & Streaming Architecture](docs/realtime.md)**: Explains the Redis pub/sub decoupling model, `@socket.io/redis-adapter` horizontal scaling, and 250ms throttling mechanism.
- 🛡️ **[Error Handling & Exceptions Catalog](docs/errors.md)**: Complete index of HTTP status codes, machine-readable `ErrorCodes`, and BullMQ retry policies across all packages.

---

## License

This project is open-source software licensed under the **[MIT License](LICENSE)**.
