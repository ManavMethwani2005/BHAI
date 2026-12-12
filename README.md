# Bhai — The Agentic Study Orchestrator

An AI-powered academic study orchestrator for engineering students, built with **Next.js App Router**, **TypeScript (strict mode)**, **Vercel AI SDK v7**, **OpenRouter**, **Zod**, and **Supabase PostgreSQL**.

Bhai connects a student's real academic records, material completion, weak-topic diagnostics, exam schedule, and study plan with specialized AI agents (**Uzi**, **Kabir**, **Lilic**) and **Pluto** note retrieval inside one grounded, streaming workspace.

---

## 1. Project Overview

### What Bhai Does
Bhai acts as a central **Master Super Agent** that inspects a student's academic state through Zod-validated backend tools before answering, delegates specialized requests to dedicated AI sub-agents, persists study-plan updates and generated question banks, and exposes per-turn telemetry via a **Developer Trace** drawer.

### Problem It Solves
Engineering students juggling backlogs (ATKTs), approaching semester exams, and scattered study materials often receive generic advice from standard chatbots that ignore their actual scores and progress. Bhai grounds every recommendation in retrieved student data—flagging weak modules, surfacing existing notes and question packs, and scheduling targeted revision tasks.

### Agentic AI Capabilities
- **Multi-step tool orchestration** (`stopWhen: stepCountIs(5)`) using Vercel AI SDK v7 `streamText`.
- **Intent-based specialist delegation** to **Uzi** (university/ATKT rules), **Kabir** (QBank/IMP/PYQ-style/VIVA generation), and **Lilic** (step-by-step concept explanations).
- **Pre-token automatic fallback** across configurable OpenRouter models with 20s per-chunk/first-token timeouts and duplicate-mutation guards.

---

## 2. Key Features

- **Three Student Personas**: Switch seamlessly between **Rohan Sharma** (Sem 5, OS ATKT), **Priya Nair** (Sem 6, 2 ATKTs), and **Arjun Deshmukh** (Sem 7, exam-week), with isolated dashboards and conversations.
- **Five Zod-Validated Backend Tools**: `get_student_progress`, `get_weak_topics`, `get_agent_artifacts`, `get_study_plan`, and `mutate_study_plan_or_recommend_action`.
- **Specialist AI Agents**: Separate LLM calls with dedicated system prompts and Zod schemas for **Uzi**, **Kabir**, and **Lilic**, plus live handoff event indicators.
- **Pluto Artifact Retrieval**: Surfaces existing saved Pluto notes (e.g., *Banker's Algorithm*) alongside Kabir packs and Lilic doubts.
- **Interactive Action Cards**: Structured, validated cards (`SCHEDULE_REVISION`, `OPEN_PLUTO_NOTE`, `OPEN_KABIR_PACK`, `START_QUIZ`, `ASK_UZI_RULE`) distinguishing persisted changes, existing artifacts, and recommendations.
- **Streaming Responses**: Progressive SSE UIMessage streaming with live tool status (`running` / `completed` / `failed`), safe Markdown rendering, and client abort support.
- **Multi-Model Fallback**: Automatic single-attempt fallback on timeout, HTTP 429, provider errors, or `simulateFailure` toggle.
- **Developer Trace Drawer**: Per-turn inspection of `modelUsed`, `fallbackTriggered`, `totalLatencyMs`, individual tool latencies/args/status, `tokenUsage`, `estimatedCostUsd`, and `cacheHit`.
- **Persistent Per-Student Chat History**: Stored in Supabase PostgreSQL (`chat_messages`) ordered by `seq`, restored across page refreshes and persona switches, and cleared per student via **New Chat**.
- **Supabase PostgreSQL Persistence**: Normalized relational schema with JSONB artifact preservation, Row Level Security (RLS), and bounded serverless connection pooling (`pg`).

---

## 3. Architecture

```mermaid
flowchart LR
  UI["Next.js Client UI<br/>(ChatPanel + StudentSnapshot + TraceDrawer)"]
  API_CHAT["POST /api/chat"]
  API_HIST["GET/DELETE /api/bhai/chat-history"]
  API_STU["GET /api/bhai/student"]
  API_RST["POST /api/bhai/reset (Dev Only)"]

  ORCH["Bhai Orchestrator<br/>lib/agent/orchestrator.ts"]
  LLM["Reliability & Fallback<br/>lib/agent/llm.ts (OpenRouter)"]
  TRACE["Per-Turn Trace<br/>lib/agent/trace.ts"]

  TOOLS["5 Backend Tools<br/>lib/agent/tools.ts"]
  SPEC["3 Specialist Agents<br/>lib/agent/specialists.ts<br/>(Uzi · Kabir · Lilic)"]

  DB["Database Layer<br/>lib/agent/db.ts (pg.Pool)"]
  PG[("Supabase PostgreSQL<br/>students · study_tasks ·<br/>agent_artifacts · chat_messages")]

  UI -->|"SSE Stream"| API_CHAT
  UI -->|"Restore / Clear"| API_HIST
  UI -->|"Refresh Snapshot"| API_STU
  UI -->|"Reset Demo"| API_RST

  API_CHAT --> ORCH
  ORCH --> LLM
  ORCH --> TRACE
  ORCH --> TOOLS
  ORCH --> SPEC

  API_HIST --> DB
  API_STU --> DB
  API_RST --> DB
  TOOLS --> DB
  SPEC --> DB
  SPEC --> LLM
  DB --> PG
```

### Message & Study-Plan Mutation Flow
1. The client sends `{ studentId, message, messages, userMessageId, assistantMessageId, simulateFailure? }` to `POST /api/chat`.
2. `runBhaiOrchestrator()` validates the request with `ChatRequestSchema`, loads the student from `db.ts`, verifies `OPENROUTER_API_KEY`, and persists the user message once (`ON CONFLICT (id) DO NOTHING`).
3. `streamText` executes up to `MAX_AGENT_STEPS` (`5`) steps, invoking backend tools or delegating to Uzi/Kabir/Lilic.
4. Study-plan mutations (`SCHEDULE_REVISION`) call `addStudyTask()` (`INSERT INTO study_tasks` with a partial unique index preventing duplicate pending tasks); Kabir packs call `addAgentArtifact()` (`INSERT INTO agent_artifacts` with `artifact_data JSONB`).
5. On completion or interruption, the assistant message (accumulated text, tool activities, handoffs, action cards, trace, and any error) is persisted to `chat_messages`, and the frontend refreshes the right-column Student Snapshot if a mutation occurred.

---

## 4. Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js `16.5.1` (App Router, Turbopack), React `19.3.1` |
| Language & Styling | TypeScript `^5` (`strict: true`), Tailwind CSS `4.3.3` |
| AI Orchestration | Vercel AI SDK (`ai` `7.1.4`), `@ai-sdk/openai-compatible` (`3.0.104`) |
| LLM Provider | OpenRouter (`https://openrouter.ai/api/v1`) |
| Validation | Zod `4.6.7` (all tool inputs/outputs, API payloads, DB records, traces) |
| Database | Supabase PostgreSQL (`pg`, `@types/pg`) with RLS enabled |
| Deployment | Vercel (serverless functions + partial prerendering) |

---

## 5. Project Structure

```text
app/
  api/
    chat/route.ts                # Streaming orchestrator endpoint (POST)
    bhai/
      student/route.ts           # Student snapshot read endpoint (GET)
      chat-history/route.ts      # Per-student history read/clear (GET, DELETE)
      reset/route.ts             # Demo reset endpoint (disabled in production)
  page.tsx                       # Server loader using connection() + Suspense
  layout.tsx & globals.css       # Light-theme root layout & Tailwind styles
components/
  layout/WorkspaceLayout.tsx     # Two-column workspace, persona state, SSE wiring
  persona/PersonaSwitcher.tsx    # Rohan / Priya / Arjun switcher
  chat/                          # ChatPanel, ChatMessage, ChatInput, MarkdownMessage,
                                 # StarterPrompts, ToolActivity, ActionCard
  dashboard/                     # StudentSnapshot, ProgressCard, WeakTopics,
                                 # StudyPlan, ArtifactsPanel
  developer/TraceDrawer.tsx      # Slide-over developer telemetry drawer
lib/
  agent/
    orchestrator.ts              # Central Bhai orchestrator & action-card normalizer
    llm.ts                       # OpenRouter config, timeout, primary/fallback runner
    tools.ts                     # 5 Zod-validated backend tools
    specialists.ts               # Uzi, Kabir, Lilic handlers & handoff events
    trace.ts                     # Per-turn trace collector & cost estimator
    db.ts                        # pg.Pool persistence + JSON/mock test adapter
    schemas.ts & types.ts        # Zod schemas & inferred TypeScript types
  client/chat-stream.ts          # Client SSE parser & tool label mapping
  utils/errors.ts                # AppError & normalized API error responses
data/
  seed.json                      # Immutable demonstration dataset (3 personas)
  state.json                     # Local JSON fallback runtime state
supabase/migrations/
  001_init.sql                   # Core relational schema + RLS
  002_chat_history.sql           # chat_messages table + RLS
scripts/
  seed-db.ts                     # Idempotent PostgreSQL seeder
  smoke-*.ts                     # 7 automated verification suites
```

---

## 6. Demo Personas

> **Disclaimer:** All three personas, academic scores, exam dates, and artifacts are **seeded demonstration data** (`data/seed.json`) created for evaluation—not real student records.

| Persona | ID | Semester | Status | Academic Profile |
|---|---|---|---|---|
| **Rohan Sharma** | `rohan` | Sem 5 (MU) | At-risk student | **1 ATKT** in Operating Systems (exam in 4 days); OS BH Notes at **42%** (18 pages left), 0/3 PYQs; Deadlocks quiz **30%**, Memory Management **45%**; 1 overdue task; existing *Banker's Algorithm* Pluto note & Deadlocks Kabir QBank. |
| **Priya Nair** | `priya` | Sem 6 (MU) | At-risk student | **2 ATKTs** (SPCC, Software Engineering); low material completion (0%–33%); multiple weak modules; **0 saved artifacts** initially; 2 overdue + 3 pending tasks. |
| **Arjun Deshmukh** | `arjun` | Sem 7 (MU) | Exam-week student | **0 ATKTs**; high completion (75%–90%) across NLP, Distributed Computing, and Deep Learning; 2 targeted weak modules (*Transformers & Attention* 54%, *Consensus & Replication* 56%); multiple Pluto, Kabir, and Lilic artifacts. |

---

## 7. Getting Started

### Prerequisites
- Node.js 20+ and npm
- An OpenRouter API key
- A Supabase PostgreSQL project (optional for local JSON fallback mode)

### Setup
```bash
git clone <your-repo-url>
cd BHAI
npm install
cp .env.example .env.local
```

Populate `.env.local` with your credentials, then start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 8. Environment Variables

Defined in [`.env.example`](file:///e:/Full%20stack%20projs/BHAI/.env.example) (placeholders only—never commit `.env.local` or real secrets):

| Variable | Required | Purpose |
|---|---|---|
| `OPENROUTER_API_KEY` | **Yes** (for live AI) | Server-side API key for OpenRouter (`https://openrouter.ai/api/v1`). |
| `PRIMARY_MODEL` | Optional | Primary OpenRouter model ID (defaults to `openai/gpt-4o-mini`). |
| `FALLBACK_MODEL` | Optional | Secondary OpenRouter model ID used on failure/timeout (defaults to `google/gemini-2.0-flash-001`). |
| `SIMULATE_PRIMARY_FAILURE` | Optional | Set `"true"` to force primary failure in dev/testing (default `"false"`). |
| `DATABASE_URL` | **Yes** (for Postgres) | Supabase Pooler PostgreSQL URI for runtime queries. If omitted, `db.ts` falls back to `data/state.json`. |
| `DIRECT_URL` | Optional | Direct port-5432 PostgreSQL URI used only by `scripts/seed-db.ts` if different from `DATABASE_URL`. |

*(Optional production override: `ALLOW_DEMO_RESET=true` enables `POST /api/bhai/reset` in production; it is disabled by default.)*

---

## 9. Supabase Setup

> **Note:** Both migrations have already been applied to the current demo database. For any **new** Supabase installation, run the steps below in order.

1. **Apply core schema**: Open Supabase Dashboard → **SQL Editor** and run [`supabase/migrations/001_init.sql`](file:///e:/Full%20stack%20projs/BHAI/supabase/migrations/001_init.sql).
2. **Apply chat history schema**: Run [`supabase/migrations/002_chat_history.sql`](file:///e:/Full%20stack%20projs/BHAI/supabase/migrations/002_chat_history.sql).
3. **Seed personas (idempotent)**:
   ```bash
   npx tsx scripts/seed-db.ts
   ```
   `seed-db.ts` validates `data/seed.json` with Zod and inserts inside a transaction using `ON CONFLICT DO NOTHING` so rerunning never overwrites existing records.
4. **Runtime Connection Pooling**: `lib/agent/db.ts` caches a bounded `pg.Pool` (`max: 5`, `idleTimeoutMillis: 10000`, `connectionTimeoutMillis: 5000`, SSL enabled for remote hosts) on `globalThis.__bhaiPgPool` for Vercel serverless compatibility. Use Supabase's IPv4 **Session Pooler** (`:5432`) or **Transaction Pooler** (`:6543`) URI in `DATABASE_URL`.

---

## 10. Testing

All smoke suites run safely in isolation (`BHAI_USE_JSON_DB=true` or mocked in-memory `PgPoolLike` / `MockLanguageModelV3`) and never connect to or mutate a production database:

```bash
# Typecheck, lint, and production build
npx tsc --noEmit
npm run lint
npm run build

# Smoke test suites
npx tsx scripts/smoke-db.ts            # PostgreSQL adapter, JSONB, transactions & chat history
npx tsx scripts/smoke-data.ts          # Seeded personas, Zod invariants & resetState()
npx tsx scripts/smoke-tools.ts         # 5 backend tools & action cards
npx tsx scripts/smoke-specialists.ts   # Uzi, Kabir, Lilic & handoff events
npx tsx scripts/smoke-reliability.ts   # Timeouts, 429s, fallback, token/cost trace
npx tsx scripts/smoke-orchestrator.ts  # Streaming, maxSteps, side-effect guard, partial persist
npx tsx scripts/smoke-e2e.ts           # API routes, security guards & SSE client parser
```

---

## 11. Reliability and Security

- **Primary / Fallback**: `executeWithReliability()` (for specialists) and `runBhaiOrchestrator()` (for streaming) attempt the primary model once and fall back once to `FALLBACK_MODEL`.
- **Timeouts & Cancellation**: `createAttemptAbortController()` bounds first-token latency and inter-chunk stalls (20s default) and forwards `request.signal` so client aborts cancel cleanly without triggering fallback.
- **Duplicate Mutation Prevention**: If the primary stream starts any tool call, emits a handoff, or emits text tokens before failing, fallback restart is blocked (`primaryUnsafeToRestart`), preventing duplicate `state.json`/PostgreSQL writes. Pending study tasks are also guarded by `idx_study_tasks_unique_pending`, and chat messages use `ON CONFLICT (id) DO NOTHING`.
- **Student Isolation & RLS**: Every query and mutation is scoped by validated `studentId`. RLS is enabled on all 11 PostgreSQL tables with zero public/anon policies.
- **Production Protections**: `POST /api/bhai/reset` returns `403 DEMO_RESET_DISABLED` in production unless `ALLOW_DEMO_RESET=true`, and per-request `simulateFailure` is stripped in `POST /api/chat` when `NODE_ENV === "production"`.
- **Secrets**: `OPENROUTER_API_KEY` and `DATABASE_URL` are read strictly server-side and never included in client bundles, logs, or error responses.

---

## 12. Deployment (Vercel)

1. Push the repository to GitHub and import it into Vercel.
2. Configure the required production environment variables in Vercel Project Settings:
   - `OPENROUTER_API_KEY`
   - `DATABASE_URL` (Supabase IPv4 Pooler URI)
   - `PRIMARY_MODEL` and `FALLBACK_MODEL` (optional; defaults provided)
3. Ensure `001_init.sql` and `002_chat_history.sql` are applied and `scripts/seed-db.ts` has been run against your Supabase database.
4. Deploy. `POST /api/bhai/reset` is automatically locked in production.

---

## 13. Demo Walkthrough (2–3 Minutes)

1. **Persona Switching**: Start on **Rohan Sharma** (notice OS ATKT, 42% BH Notes, Deadlocks 30%, 1 overdue task). Switch to **Priya Nair** (2 ATKTs, 0 saved artifacts) and **Arjun Deshmukh** (Sem 7, exam-week), then return to Rohan.
2. **Multi-Tool Diagnosis**: Click *"Where am I weak right now and what should I fix first?"* — watch live tool indicators (`Checking weak topics`, `Retrieving student progress`, `Checking study plan & exams`) and formatted Markdown output.
3. **Specialist Handoff**: Ask *"Explain Banker's Algorithm simply"* (delegates to **Lilic**) or *"Can I clear my OS ATKT?"* (delegates to **Uzi** with sample MU rules).
4. **Action Card & Live Persistence**: Ask *"Plan my next 3 days for Operating Systems"* — observe the `SCHEDULE_REVISION` Action Card (`Persisted in Study Plan`) and the immediate update in the right-hand **Exams & Study Plan** panel.
5. **Simulated Fallback & Developer Trace**: Toggle **Simulate Fallback** in the `Dev` bar, send a query, then open **Developer Trace** to verify `fallbackTriggered: true`, `modelUsed`, tool latencies, token usage, and estimated cost.
6. **Persistent Chat History**: Refresh the browser — Rohan's conversation and Action Cards restore automatically; click **New Chat** to clear only the active student's history.

---

## 14. Limitations & Disclaimers

- **Seeded Academic Data**: All student profiles, quiz/lab scores, reading hours, and exam schedules are fictional demonstration data.
- **Sample University Rules (Uzi)**: Uzi's Mumbai University (MU) and Gujarat Technological University (GTU) rules are a small **SAMPLE / DEMONSTRATION** knowledge base, not verified official university regulations.
- **AI-Generated Practice Questions (Kabir)**: Kabir's `PYQ-style` packs are explicitly labeled as **AI-generated practice questions**, not actual historical university exam papers.
- **Token & Cost Estimates**: `estimatedCostUsd` in the Developer Trace is calculated from a configurable pricing table (`MODEL_PRICING_USD_PER_1M`) for estimation only, not actual OpenRouter billing records.
