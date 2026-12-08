# ThermoShift AI

**Tagline:** Protect Workers. Recover Operations. Build Resilience.

ThermoShift AI is an operational planning, thermal-disruption recovery, and supervisor decision-support web platform for construction corridors and infrastructure worksites. Core scheduling, validation, scenario simulation, and reporting run deterministically independent of external AI services.

---

## Architecture

- **Operations Research & Domain Core (`src/domain/`)**
  - `types.ts`: Domain schemas for worksite zones, workers, equipment, dependencies, thermal observations, configurable policies, validator diagnostics, and copilot metadata.
  - `demoData.ts`: Synthetic highway corridor rehabilitation dataset (`HWY-I95-S4` — 24 workers, 6 zones, 6 equipment units, 20 interconnected tasks across a 2-day, 48-slot planning horizon).
  - `dependencyGraph.ts`: Directed acyclic graph (DAG) topological sorting (Kahn's algorithm), DFS cycle detection, forward/backward critical-path analysis, and downstream delay propagation.
  - `recoveryEngine.ts`: Deterministic discrete-slot constraint scheduler enforcing 9 mandatory constraints with bounded contention resolution across four Pareto strategies (`deadline`, `cost`, `stability`, `balanced`) alongside an unrecovered `original` baseline and a fair `first-feasible` baseline under identical constraints. Records measured per-run `executionTimeMs` and `searchStepsUsed`.
  - `validator.ts`: Independent audit engine validating every slot assignment against configured operational, thermal, recovery, qualification, occupancy, dependency, deadline, and continuity rules (`requiresHumanReview` flagged on missing weather/telemetry observations; verifies configured constraints only, not occupational safety certification).
  - `simulator.ts`: Pure scenario sandbox cloning state without mutating the live workspace.
  - `copilotContext.ts`: Structured operational summary builder grounding AI explanations in verified engine outputs, critical path IDs, deferred task diagnostics, and strategy comparisons.
  - `exports.ts`: Formula-safe CSV schedule generator and JSON multi-strategy comparison exporter embedding calculated results, input assumptions, validation statuses, and prototype limitations.

- **Backend Reliability, Session Workspaces & AI (`server.ts`, `src/server/`)**
  - `workspaceStore.ts`: `WorkspaceStore` abstraction backed by bounded `MemoryWorkspaceStore` (max 500 concurrent workspaces, 24h idle TTL, LRU eviction) and HMAC-SHA256 `HttpOnly` session cookies (`ts_workspace_sid`) so every browser visitor receives an isolated workspace without mandatory registration.
  - `rateLimiter.ts`: Dependency-free fixed-window IP rate limiter executed ahead of JSON body parsing (`/api`: 180 req/min; `/api/copilot`: 20 req/min) returning `429` with `Retry-After`.
  - `geminiClient.ts`: Server-side `@google/genai` client with configurable primary and secondary models, `AbortController` request timeouts, bounded exponential backoff + jitter retries on transient `429`/timeout/`5xx`/`UNAVAILABLE` errors, automatic primary-to-secondary failover, credential redaction in warning strings, and deterministic fallback responses.
  - `server.ts`: Express server supporting configurable `PORT`, `trust proxy`, `512kb` JSON limits, same-origin CSRF origin/header guards, Vite middleware in development, static `dist/` serving in production, and endpoints `/api/health`, `/api/state`, `/api/reset-demo`, `/api/decisions`, and `/api/copilot`.

- **Frontend (`src/App.tsx`, `src/components/`, `src/state/`)**
  - React, TypeScript, Tailwind CSS v4 (Light & Dark themes + `@media print` report formatting), Recharts, and Lucide icons across 7 modules: Command Center, Worksite Management, Dependency Intelligence, Recovery & Gantt, Scenario Simulator, Gemini AI Copilot, and Reports & Decisions.
  - Zero workforce or operational state stored in browser `localStorage` (only `thermoshift_theme` preference is persisted client-side).

---

## Verified Benchmark Output (`HWY-I95-S4`)

Measured from the deterministic engine (`20` tasks total; `2` completed pre-window):

| Plan / Strategy | Scheduled | Completed | Deferred | CP Delay | Est. Cost | Crew Reassign. | Labor Util. | Equip Util. | Engine Time | Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| Original Operational Schedule | 18 | 2 | 0 | +0h | $11,225 | 0 | 21.3% | 16% | ~4.2 ms | Invalid (35 violations) |
| First-Feasible Baseline | 17 | 2 | 1 | +8h | $11,848 | 29 | 20.8% | 16% | ~25.9 ms | Valid (0 errors) |
| Deadline Recovery | 17 | 2 | 1 | +8h | $11,639 | 4 | 20.8% | 16% | ~19.8 ms | Valid (0 errors) |
| Cost-Efficient Recovery | 17 | 2 | 1 | +8h | $10,653 | 30 | 20.8% | 16% | ~11.4 ms | Valid (0 errors) |
| Workforce Stability | 17 | 2 | 1 | +8h | $11,534 | 0 | 20.8% | 16% | ~13.6 ms | Valid (0 errors) |
| Balanced Recovery | 17 | 2 | 1 | +8h | $10,723 | 22 | 20.8% | 16% | ~13.0 ms | Valid (0 errors) |

*(Live UI Gemini verification observed primary `gemini-4-hydrogen` unavailability failing over cleanly to secondary `gemini-3.1-flash-lite` in ~13.7s with UI tier/latency attribution.)*

---

## Environment Configuration

Configure via environment variables (see `.env.example`):

- `PORT`: Listening port (`3000` default).
- `GEMINI_API_KEY`: Server-side Gemini API key (never exposed to browser code; optional deterministic fallback operates when absent or unreachable).
- `GEMINI_PRIMARY_MODEL`: Primary model ID (`gemini-4-hydrogen` default).
- `GEMINI_SECONDARY_MODEL`: Failover model ID (`gemini-3.1-flash-lite` default).
- `GEMINI_TIMEOUT_MS`: Per-attempt upstream timeout in milliseconds (`7000` default).
- `GEMINI_MAX_RETRIES`: Bounded retries per model tier (`1` default).
- `WORKSPACE_SESSION_SECRET`: HMAC signing key for session cookies (falls back to ephemeral runtime key if unset).
- `APP_URL`: Deployed origin URL.

---

## Commands

```bash
npm install
npm run lint                                                    # TypeScript check (tsc --noEmit)
npx --yes tsx --test src/domain/engine.test.ts src/server/server.test.ts
npm run build                                                   # Production Vite bundle -> dist/
npm run dev                                                     # Development server (Vite + Express)
NODE_ENV=production PORT=3000 npm run start                     # Standalone production server (Node >= 22)
```

---

## Known Prototype & Deployment Limitations

1. **Bounded Heuristic Search**: Candidate strategies optimize within finite search budgets (`searchStepsUsed` / `searchBudgetExhausted`) to satisfy mandatory constraints and do not prove global mathematical optimality.
2. **Operational Constraint Check vs. Safety Certification**: Engine validation verifies configured software rules only; field release requires certified human supervisor inspection and regulatory compliance sign-off.
3. **Session-Memory Persistence Scope**: Because external cloud database provisioning was not enabled for this deployment, unauthenticated visitor workspaces currently live in bounded server process memory (`MemoryWorkspaceStore`, max 500 sessions / 24h TTL). Process restarts or multi-replica horizontal scaling without sticky sessions will clear session state unless a durable database adapter (e.g., Firestore, PostgreSQL, or Redis) implements `WorkspaceStore`.
4. **Synthetic Benchmark Defaults**: `HWY-I95-S4` metrics, crew wages, and thermal policy thresholds are synthetic engineering demonstration parameters.
