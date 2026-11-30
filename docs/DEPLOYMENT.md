# Deployment & Architecture Notes

THE ORACLE consists of two distinct layers with different runtime and deployment
requirements:

1. **Frontend (`src/` → `dist/`)**: A React + Vite single-page application (SPA)
   compiled by `npm run build` into static assets in `dist/`. The frontend bundle
   contains no server code, requires no database credentials, and never connects
   directly to PostgreSQL.
2. **Backend (`src/server/`)**: A Node.js HTTP read API (`src/server/api.ts`,
   `src/server/index.ts`), persistent PostgreSQL 16+ `PublicationRegistry`
   adapter (`src/server/postgres-registry.ts`), PostgreSQL-backed + in-memory
   Gemini RPM rate limiter (`src/server/gemini-rate-limiter.ts`), and SQL
   migration/security-audit runner (`src/server/migrate.ts`,
   `src/server/migrations/0001_oracle_ledger_v1_10.sql`,
   `src/server/migrations/0002_gemini_rate_limiter.sql`,
   `src/server/migrations/audit_v1_10.sql`) implementing Official Publication
   Protocol v1.10 (`docs/PUBLICATION-API-CONTRACT.md`).

> **Current deployment status**:
> - **Neon Production PostgreSQL 16**: Migration `0001_oracle_ledger_v1_10.sql` has been applied to the Neon `production` branch (`wispy-cell-45340306`), with `oracle_ledger` tables, append-only triggers, `SECURITY DEFINER` RPCs, and restricted `oracle_app` runtime permissions verified. Migration `0002_gemini_rate_limiter.sql` adds optional cross-instance `oracle_runtime` RPM coordination (`PostgresGeminiRateLimiter` gracefully falls back to in-memory limiting until `0002` is applied via `.github/workflows/neon-production-migration.yml`).
> - **Render Web Service (`npm run build` → `npm start`)**: Deployed and live with `DATABASE_URL` connected as `oracle_app`. When `dist/index.html` is built (`npm run build`), the Node.js server in `src/server/index.ts` serves both the `/v1/*` JSON API and the public React SPA (`dist/`) with client-side route fallback from a single free Render service (`$0/month`).
> - **Stage 2B-2C backend vs. pending frontend Explore integration**: The Node.js server exposes `POST /v1/forecasts` and `GET /v1/forecasts/status` backed by server-side Gemini interpretation (`gemini-3.5-flash-lite` by default, configurable via `GEMINI_MODEL`), proactive RPM/spacing rate limiting (`4 RPM` / `5s` default ceiling with HTTP `429` + `Retry-After` propagation), and the deterministic scientific pipeline (`runScientificForecastPipeline`). Connecting the frontend Explore UI (`src/pages/Explore.tsx`) to `POST /v1/forecasts` remains a separate pending stage; until that stage lands, `/explore` continues to run local deterministic exploration only.

---

## 1. Frontend deployment (static SPA)

The frontend (`dist/`) can be deployed as a static site to serve the interface
and the bundled illustrative (`demo: true`) archive without a backend server, or
alongside a deployed Node.js backend API.

### SPA fallback routing requirement

Every frontend route must serve `index.html`, because client-side routing happens
in the browser. Without this rule, `/predictions/ORC-2025-0007` returns a
host-level 404 on reload or when pasted into a new tab.

One config file is already committed, so pick the static host that reads it:

| Host | File already present | Action needed |
|---|---|---|
| Netlify | `public/_redirects` | None — connect the repo, publish `dist` |
| Cloudflare Pages | `public/_redirects` | None — build command `npm run build`, output `dist` |
| Vercel | `public/vercel.json` | None — detected automatically |

Any other static host requires an equivalent rewrite rule:

```
/*  /index.html  200
```

### Frontend build characteristics

- **Static artifact**: `npm run build` outputs `dist/` with no server runtime
  bundled into client code (`src/server/` is excluded by `tsconfig.app.json`).
- **Bandwidth**: the client bundle is ~1.1 MB total, of which ~400 kB is font
  files subset by `unicode-range` and fetched on demand. `og-image.png` is
  148 kB and is fetched by social crawlers only.
- **No frontend secrets**: the browser build reads no database credentials or
  API keys; `DATABASE_URL`, `NEON_API_KEY`, and `GEMINI_API_KEY` must never be
  exposed to `VITE_*` client variables.

### Before the first public frontend deploy

1. **Replace the placeholder origin** `https://the-oracle.example` in two places:
   `index.html` (canonical, `og:url`, `og:image`) and
   `src/components/layout/RouteMetadata.tsx` (`ORIGIN`). Open Graph images
   **must** be absolute URLs or previews silently break.
2. **Decide on indexing.** `index.html` currently sets
   `<meta name="robots" content="noindex, nofollow">` because the bundled archive
   holds demonstration records (`demo: true`). Remove that tag only once official
   records are served; leave it in place and search engines will ignore the site.
3. **Verify the routes** against the deployed origin, not just locally. Reload
   each one directly rather than navigating to it.
4. **Keep `demo: true` records clearly labelled.** Never present illustrative
   DEMO probabilities as official real forecasts.

### Verifying a static frontend build locally

```bash
npm run build
npx vite preview --port 4173     # serves dist/ with SPA fallback

# Every route should return 200 and contain the app shell
for r in / /explore /predictions /predictions/ORC-2025-0007 /trends /about /nope; do
  printf '%s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:4173$r")" "$r"
done
```

`vite preview` applies the SPA fallback itself, so a 200 here does **not** prove
the static host is configured. Always re-test against the real origin.

---

## 2. Backend deployment requirements (`src/server/` + PostgreSQL 16+)

Serving official predictions (`demo: false`) and the ledger read API
(`GET /v1/predictions`, `GET /v1/predictions/:id`,
`GET /v1/predictions/:id/events`) requires:

1. **A Node.js runtime environment** (Node.js 22+ recommended) running the HTTP
   service in `src/server/index.ts` (`startOracleServer()` /
   `runOracleServerCli()`).
2. **A PostgreSQL 16+ database** (`server_version_num >= 160000`) where:
   - Migrations `src/server/migrations/0001_oracle_ledger_v1_10.sql` and
     `src/server/migrations/0002_gemini_rate_limiter.sql` have been applied
     out-of-band via `runLedgerMigrations()` using a direct (non-pooled)
     administrative/migration connection.
   - The §2.5 live catalog security audit (`src/server/migrations/audit_v1_10.sql`
     via `runLedgerSecurityAudit()`) has verified `oracle_migrator` ownership
     (`NOLOGIN`) and restricted `oracle_app` runtime privileges (`compliant: true`,
     zero violations).
   - The Node.js server connects at runtime using `DATABASE_URL` configured for
     the least-privilege `oracle_app` role (`PostgresGeminiRateLimiter` also
     gracefully degrades to single-instance in-memory rate limiting if
     `0002_gemini_rate_limiter.sql` has not yet been applied to an existing
     deployment).

### Safe PostgreSQL 16+ migration & `oracle_app` verification (`npm run db:migrate`)

Before connecting Render (or any runtime host) with `DATABASE_URL`, initialize
the target **test branch** in Neon using the dedicated migration CLI
(`src/server/migrate.ts` via `npm run db:migrate`):

```bash
# 1. Obtain the DIRECT (non-pooled) administrative connection string for a
#    non-production Neon test branch (e.g. preview/pr-5-... or test/init-check)
#    in project wispy-cell-45340306:
#      neon connection-string <test-branch-name> --project-id wispy-cell-45340306

# 2. Execute the migration and §2.5 security audit against the test branch:
MIGRATION_DATABASE_URL="postgresql://neondb_owner:<owner_password>@ep-<endpoint>.<region>.aws.neon.tech/neondb?sslmode=require" \
  ORACLE_APP_PASSWORD="<strong_oracle_app_password>" \
  npm run db:migrate -- --expected-branch "<test-branch-name>"
```

#### Mandatory safety & production-protection guarantees (`npm run db:migrate`)

1. **Exclusive `MIGRATION_DATABASE_URL` (direct, non-pooled connection)**:
   - Reads **only** `MIGRATION_DATABASE_URL` — never falls back to or uses
     `DATABASE_URL`, and rejects any call where `MIGRATION_DATABASE_URL` equals
     `DATABASE_URL`.
   - Rejects pooled endpoints (`-pooler` in hostname or `pgbouncer=true` in
     query string), non-SSL Neon URLs, and connections attempting to run as
     `oracle_app` or `oracle_migrator`.
2. **Production branch blocked by default (anti-spoofing branch verification)**:
   - Never trusts a standalone environment variable label (such as
     `NODE_ENV=staging` or `MIGRATION_EXPECTED_BRANCH=staging`) by itself.
   - Probes the live PostgreSQL server (`pg_catalog.current_database()`,
     `pg_control_system()`, `pg_is_in_recovery()`, `inet_server_addr()`,
     `pg_shdescription`, and Neon hypervisor GUCs `neon.project_id`,
     `neon.branch_id`, `neon.timeline_id`).
   - Resolves the endpoint hostname (`ep-...`) to its authoritative Neon branch
     via the Neon control plane (`neon` CLI or `NEON_API_KEY` REST API) or
     verifies the server's `neon.branch_id` GUC against both
     `MIGRATION_EXPECTED_BRANCH_ID` and `NEON_PRODUCTION_BRANCH_ID`.
   - **Blocks execution immediately** if:
     - The resolved branch is `production` / `main`, or has `default: true`,
       `primary: true`, or `protected: true`;
     - The database catalog description (`COMMENT ON DATABASE`) marks it as
       `production`; or
     - The real branch identity of a remote/Neon endpoint cannot be verified
       (fail-closed).
3. **Transactional DDL, `oracle_app` provisioning, and post-migration audit**:
   - Executes `0001_oracle_ledger_v1_10.sql` and `0002_gemini_rate_limiter.sql`
     and configures `oracle_app`'s login password inside an explicit
     `BEGIN ... COMMIT` transaction (supporting both PostgreSQL superusers and
     Neon's non-superuser `neondb_owner` role). `0002_gemini_rate_limiter.sql`
     creates `oracle_runtime.gemini_rate_limits` owned by `oracle_migrator`
     plus PgBouncer-safe single-statement `SECURITY DEFINER` RPCs
     (`acquire_gemini_rate_limit_slot`, `record_gemini_rate_limit_cooldown`)
     executable only by `oracle_app`.
   - Runs `runLedgerSecurityAudit()` (§2.5 Steps A, B, and C) and verifies zero
     role-membership or privilege/ACL violations (`compliant: true`).
   - When `ORACLE_APP_PASSWORD` is provided, opens a live verification
     connection as `oracle_app` to confirm `CURRENT_USER = 'oracle_app'`,
     `SESSION_USER = 'oracle_app'`, and `SELECT` access on the three ledger
     tables.
   - Prints a sanitized report without exposing passwords, connection strings,
     API keys, or tokens.

### Installation, compilation, and startup commands

```bash
# 1. Install dependencies from the lockfile
npm ci

# 2. Validate archive, typecheck, build the frontend SPA (dist/) AND compile the
#    standalone Node.js server bundle (build/server/index.js)
npm run build

#    (Or compile only the backend bundle into build/server/index.js)
npm run build:server

# 3. Start the production HTTP read API server (executes `node build/server/index.js`)
#    Requires DATABASE_URL authenticated as the restricted `oracle_app` role.
DATABASE_URL="postgresql://oracle_app:<password>@<host>/<dbname>?sslmode=require" \
  HOST="0.0.0.0" \
  PORT="3001" \
  npm start
```

On Node.js 22+, `node src/server/index.ts` can also be invoked directly.

### Runtime startup & shutdown guarantees (`src/server/index.ts`)

When started via `npm start` (`node build/server/index.js`) or
`startOracleServer()`:

- **Uses `DATABASE_URL` (plus optional `HOST` and `PORT`)**: refuses to start if
  `DATABASE_URL` is missing or empty.
- **Executes `verifyRuntimeDatabaseRole()` before listening on any TCP port**:
  queries `pg_catalog` and rejects the connection with
  `RuntimeRoleSecurityError` if `CURRENT_USER <> 'oracle_app'`,
  `SESSION_USER <> 'oracle_app'` (for example, a superuser session disguised via
  `SET ROLE oracle_app`), or if the role holds any superuser, `INHERIT`,
  `CREATEDB`, `CREATEROLE`, `BYPASSRLS`, `REPLICATION`, role-membership, object
  ownership, schema `CREATE`, or direct table DML/DDL privilege.
- **Never executes database migrations automatically at runtime**: DDL
  migrations (`runLedgerMigrations()`) are strictly separated from the runtime
  process; supplying administrative credentials in `DATABASE_URL` causes
  immediate startup rejection.
- **Graceful shutdown on `SIGTERM` and `SIGINT`**: closes the HTTP server to new
  requests, drains in-flight connections, closes the PostgreSQL connection pool
  (`pool.end()`), and exits with code `0`.
- **No secret leakage in logs**: startup and shutdown logs redact any
  `postgres://` / `postgresql://` URIs, `password=` tokens, bearer tokens, and
  Google/Gemini API keys via `redactSecrets()` and `redactProviderSecrets()`.
  - **Server-side AI question interpretation (`GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_THINKING_LEVEL`, `GEMINI_MAX_RPM`, `GEMINI_MIN_INTERVAL_MS`)**:
    - `POST /v1/forecasts` uses `@google/genai` strictly on the Node.js server
      (default model `gemini-3.5-flash-lite`, configurable via `GEMINI_MODEL`) via
      `models.generateContent` with `responseMimeType: "application/json"`,
      `responseJsonSchema`, bounded `maxOutputTokens` (default `8192`, clamped
      `256..65536` since Gemini `maxOutputTokens` caps combined thinking +
      output tokens), and `thinkingConfig: { thinkingLevel: "LOW" }` on Gemini
      3+/4+ models (avoiding default `MEDIUM` thinking token overhead and
      omitting deprecated `temperature` on `gemini-3.5-flash-lite` and Gemini
      3.6+/3.8+).
    - **Proactive global rate limiting & `429` fast-fail protection**: every
      outgoing Gemini attempt (including retries and `MAX_TOKENS` recovery)
      acquires a global sliding-window / spacing slot (`DEFAULT_GEMINI_MAX_RPM = 4`
      within `60s`, `DEFAULT_GEMINI_MIN_INTERVAL_MS = 5000`, optional overrides
      `GEMINI_MAX_RPM` / `GEMINI_MIN_INTERVAL_MS` with zero required Render env
      vars). Wait time exceeding the remaining request deadline fails fast with
      HTTP `429` (`provider_rate_limited`, `Retry-After` header) without
      consuming upstream quota, and upstream HTTP `429` responses record a
      shared cooldown window instead of retrying aggressively every few seconds.
    - **No silent model fallback & distinct error mapping**: if `GEMINI_MODEL`
      (or default `gemini-3.5-flash-lite`) is unavailable, unknown, deprecated, or
      rejects `generateContent` structured JSON schema output, the server never
      falls back to an older model and returns an explicit provider failure
      (`HTTP 502`, `outcomeKind: "provider-failure"`,
      `error: "provider_model_unavailable"`, or `HTTP 400`-origin parameter
      rejection details distinct from `429` RPM limits and `503`/`504`
      upstream failures).
  - **Pending frontend integration**: frontend Explore integration
    (`src/pages/Explore.tsx` invoking `POST /v1/forecasts`) remains a separate
    pending stage.
  - When `GEMINI_API_KEY` is unset, the server **still starts safely**, serves
    all archive/deterministic routes and the SPA, reports `aiInterpretation.configured: false`
    on `GET /v1/health` and `GET /v1/forecasts/status`, and returns HTTP `503`
    (`outcomeKind: "provider-unavailable"`) on `POST /v1/forecasts` rather than
    crashing or pretending Gemini is active.

### Verifiable Production Integration Check (`npm run verify:forecast:prod`)

To verify the full live `POST /v1/forecasts` flow against a deployed Render
service (real Gemini `gemini-3.5-flash-lite` question interpretation → canonical
identity validation/resolution → `EvidenceHarvester` → `runScientificForecastPipeline`)
**without mocks, without modifying Render env vars, and without publishing
official predictions**:

```bash
npm run verify:forecast:prod -- --url "https://<your-render-service>.onrender.com"
```

Pass `--json` for machine-readable output or set `ORACLE_BASE_URL` in the
environment instead of `--url`.

#### Running From GitHub Actions in Your Browser (No Local Terminal or GitHub Secrets Needed)

The repository includes a **manual-only** GitHub Actions workflow
(`.github/workflows/verify-forecast-production.yml` — **"Verify Production
Forecast Flow (Manual)"**) restricted exclusively to **`workflow_dispatch` on
`main` (`refs/heads/main`)** and wired to the fixed production backend URL
`https://the-oracle-wiq1.onrender.com`. It never runs automatically on pushes,
pull requests, or deployments, rejects execution from non-`main` branches before
installing dependencies or contacting Render, accepts no custom target URL
input, and requires **zero GitHub secrets** (`GEMINI_API_KEY` and `DATABASE_URL`
stay exclusively on Render).

To run it from the GitHub web UI:

1. Open the repository on GitHub.
2. Go to the **Actions** tab.
3. Select the production verification workflow: **Verify Production Forecast Flow (Manual)**.
4. Click **Run workflow**, ensure branch **`main`** is selected, and confirm **Run workflow**.
5. Inspect the workflow run logs and the job Summary (`PASSED` or `FAILED` plus the full verification report).

> **Manual API Usage Notice:** Running this workflow is strictly manual and
> executes a quota-safe default of **2 real `POST /v1/forecasts` calls**
> (`real-gemini-to-pipeline-quantitative` + `real-gemini-incomplete-abstention`)
> spaced `16s` apart (`<= 3.75 RPM`, safely under the `4 RPM` operational
> ceiling) against the deployed Render backend, halting remaining Gemini probes
> automatically if an earlier probe hits HTTP `429` or a permanent provider
> failure. Pass `--include-extended-probes` locally if all 4 Gemini probes are
> explicitly desired. Both preflight (`GET /v1/health` and
> `GET /v1/forecasts/status`) and the initial official ledger snapshot
> (`GET /v1/predictions?includeDemo=false`) must pass before any `POST` or
> `DELETE` call is issued; if either gate fails, the verifier records the
> failure and halts immediately so no Gemini quota is consumed.

#### Safety & Verification Guarantees

- **Gate 1 — Preflight readiness gate before POST/DELETE calls**: checks both
  `GET /v1/health` and `GET /v1/forecasts/status` first. If either fails or
  reports Gemini/pipeline unready, records the failure (`abortedAtPreflight: true`,
  `abortedBeforeForecastPosts: true`, `ledgerVerified: false`, `passed: false`)
  and stops immediately before any `POST` or `DELETE` calls.
- **Gate 2 — Initial official ledger snapshot gate before POST/DELETE calls**:
  before sending any `POST` or `DELETE` requests, fetches
  `GET /v1/predictions?includeDemo=false` and validates HTTP `200`, valid JSON,
  integer `officialCount`, `demoCount === 0`, `count` consistency, `predictions`
  array length, non-demo entries, and non-empty unique official prediction IDs.
  If this initial read fails or is inconsistent, aborts immediately
  (`abortedBeforeForecastPosts: true`, `ledgerVerified: false`, `passed: false`),
  executes zero `POST` and zero `DELETE` requests, marks downstream checks
  `skipped`, and explicitly reports that ledger immutability could not be
  verified (never claiming `Ledger mutated: false` without verified snapshots).
- **Zero mocks & zero fabricated evidence**: executes real HTTPS requests
  against `/v1/health`, `/v1/forecasts/status`, `/v1/predictions?includeDemo=false`,
  and `POST /v1/forecasts`. Never injects `submittedEvidence`, fake
  probabilities, or mock Gemini responses, and rejects `skipped-offline`
  responses in production mode.
- **Zero official publication writes**: never invokes `POST /v1/publications` or
  `POST /v1/predictions/:id/events`, never transmits `ORACLE_PUBLICATION_TOKEN`,
  and asserts that `officialCount` and sorted official prediction IDs remain
  identical before and after running the probes.
- **Zero secret exposure**: refuses target URLs with embedded credentials,
  enforces HTTPS for non-loopback hosts, redacts errors, and fails immediately
  if any response payload or header leaks `AIza...`, `postgresql://user:pass@`,
  or `Bearer` secret patterns.
- **Distinction from automated CI tests**: `src/server/gemini-forecast.test.ts`
  and `src/server/forecast-production-integration.test.ts` run with mocked
  Gemini clients (and real PostgreSQL 16 + real `startOracleServer()` + real
  `runScientificForecastPipeline` in `forecast-production-integration.test.ts`)
  to exercise deterministic CI paths, including simulated provider failures
  (`429`/`502`/`503`/`504`) and scientific pipeline failures (`422`/`500`) without
  mutating live production. Those mocked-Gemini CI suites must never be
  represented as a replacement for running `npm run verify:forecast:prod`
  against the deployed service.
- **Transient vs. permanent failure classification & client headroom**:
  `npm run verify:forecast:prod` defaults to `--forecast-timeout-ms 45000`
  (above `MAX_GEMINI_TIMEOUT_MS = 30000` plus downstream evidence harvesting)
  and classifies probe failures in `failureBreakdown` (`transientProviderFailures`
  for retryable `429`/`502`/`503`/`504` vs. `permanentProviderFailures`,
  `pipelineFailures`, `clientNetworkOrTimeouts`, and `otherFailures`).

---

## 3. Environment variables & secrets reference

Never hardcode, log, or commit real credentials. The table below lists the
variables used across the backend runtime, Render AI configuration, migrations,
and CI workflows using placeholder formats only:

| Scope | Variable / Secret | Required? | Purpose & placeholder format |
|---|---|---|---|
| Backend runtime (`src/server/index.ts`) | `DATABASE_URL` | Required when running backend | PostgreSQL 16+ connection string for the restricted `oracle_app` runtime role, e.g. `postgresql://oracle_app:<password>@<host>/<dbname>?sslmode=require` |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_API_KEY` | Optional (required for AI question interpretation on `POST /v1/forecasts`) | Server-only Google Gemini API key (`<your-gemini-api-key>`). Set on Render **Environment** as a secret variable; never prefix with `VITE_` or commit real keys. When unset, archive/deterministic features continue running safely and AI forecasting explicitly reports unavailable |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_MODEL` | Optional (default `gemini-3.5-flash-lite`) | Gemini model identifier supporting `generateContent` + structured JSON schema output for canonical question parsing, e.g. `gemini-3.5-flash-lite` (`15 RPM` / `500 RPD` free-tier headroom, low latency) or `gemini-3.8-flash`. No silent fallback to older models occurs if the configured model is unavailable |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_TIMEOUT_MS` | Optional (default `28000`, clamped `1000..30000`) | Total server-side request deadline in milliseconds per Gemini interpretation call (covers all retry attempts and backoff delays, capped at `30000` ms) |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_ATTEMPT_TIMEOUT_MS` | Optional (default `round(GEMINI_TIMEOUT_MS * 0.65)` = `18200` when `GEMINI_MAX_ATTEMPTS === 2`, `round(GEMINI_TIMEOUT_MS * 0.45)` when `>= 3`, or `GEMINI_TIMEOUT_MS` when `1`; clamped `1000..GEMINI_TIMEOUT_MS`) | Fresh per-attempt HTTP timeout in milliseconds so slow responses (`13..18` s) complete cleanly without false timeouts while still preserving bounded retry budget within `GEMINI_TIMEOUT_MS` |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_MAX_ATTEMPTS` | Optional (default `2`, clamped `1..3`) | Maximum bounded attempts per Gemini request (`GeminiQuestionInterpreter` owns retries with equal-jitter exponential backoff `600..3000` ms; `@google/genai` SDK `retryOptions.attempts` is pinned to `1` so retries never multiply across layers and transient `503`s cannot exhaust `3/4` of a minute's RPM quota in one request) |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_MAX_OUTPUT_TOKENS` | Optional (default `8192`, clamped `256..65536`) | Maximum output token budget passed to Gemini (`gemini-3.5-flash-lite` and `gemini-3.8-flash` support up to `65536` output tokens). If `finishReason='MAX_TOKENS'` occurs on an earlier attempt with headroom below `65536`, at most one bounded doubling retry is attempted within the remaining global deadline; truncated JSON is never accepted |
| Backend runtime (`src/server/gemini-provider.ts`) | `GEMINI_THINKING_LEVEL` | Optional (default `low` on Gemini 3+/4+; `default` on older models; allowed: `low`, `medium`, `high`, `minimal`, `default`) | Thinking effort configured via `thinkingConfig.thinkingLevel`. `gemini-3.5-flash-lite` defaults to `low` for reliable JSON canonicalization with low latency and also supports `minimal`; `gemini-3.8-flash` rejects unsupported `minimal` |
| Backend runtime (`src/server/gemini-rate-limiter.ts`) | `GEMINI_MAX_RPM` | Optional (default `4`, clamped `1..1000`) | Global maximum Gemini requests allowed per rolling `60,000 ms` window across concurrent requests and retries (kept safely below Gemini free-tier `5 RPM` ceiling; enforced via PostgreSQL `oracle_runtime` when migrated, with automatic in-memory fallback) |
| Backend runtime (`src/server/gemini-rate-limiter.ts`) | `GEMINI_MIN_INTERVAL_MS` | Optional (default `5000`, clamped `0..60000`) | Minimum spacing in milliseconds enforced between consecutive Gemini `generateContent` calls to prevent short bursts triggering HTTP `429` |
| Backend runtime (`src/server/index.ts`) | `PORT` | Optional (default `3001`) | TCP port for the Node.js HTTP read API & static SPA server |
| Backend runtime (`src/server/index.ts`) | `HOST` | Optional (default `0.0.0.0`) | Bind address for the Node.js HTTP read API & static SPA server |
| Backend runtime (`src/server/index.ts`) | `ORACLE_PUBLICATION_TOKEN` | Optional (fail-closed if unset) | High-entropy bearer secret (>= 16 chars) authorizing trusted server-side calls to `POST /v1/publications` and `POST /v1/predictions/:id/events` |
| Backend runtime (`src/server/index.ts`) | `ORACLE_CORS_ORIGIN` | Optional (default: same-origin only; `*` rejected) | Explicit non-wildcard `Access-Control-Allow-Origin` origin when the frontend is hosted on a separate domain; omitted by default for same-origin deployments |
| Frontend build (`src/lib/api-client.ts`) | `VITE_ORACLE_API_URL` | Optional (default same-origin `""`) | Base URL of the backend API when the static SPA is hosted on a separate origin from the Node.js server |
| One-off migration / audit (`src/server/migrate.ts`) | `MIGRATION_DATABASE_URL` *(caller-supplied)* | Required when applying DDL | Direct (non-`-pooler`) PostgreSQL 16+ admin/migration connection string used to run `runLedgerMigrations()` and `runLedgerSecurityAudit()` |
| One-off migration / audit (`src/server/migrate.ts`) | `ORACLE_APP_PASSWORD` *(caller-supplied)* | Required for `npm run db:migrate` | Strong password (>= 60 bits of entropy: 12+ chars with uppercase, lowercase, digits, and symbols) assigned to the `oracle_app` login role and verified via live TCP login |
| GitHub Actions CI (`.github/workflows/postgres-ci.yml`) | `TEST_DATABASE_ADMIN_URL` | Set by CI workflow | Ephemeral connection string pointing to the per-run `postgres:16` Docker service container in GitHub Actions |
| GitHub Actions Neon PR workflow (`.github/workflows/neon-workflow.yml`) | `vars.NEON_PROJECT_ID` | Required in GitHub Actions | Repository variable storing the Neon project ID (`wispy-cell-45340306`) |
| GitHub Actions Neon PR workflow (`.github/workflows/neon-workflow.yml`) | `secrets.NEON_API_KEY` | Required in GitHub Actions | Repository secret storing the Neon API key used to create/delete temporary PR branches and resolve branch identity |
| GitHub Actions Neon PR workflow (`.github/workflows/neon-workflow.yml`) | `secrets.ORACLE_APP_PASSWORD` | Required in GitHub Actions | Repository secret storing the password assigned to `oracle_app` when running `npm run db:migrate` against temporary PR `preview/` branches |
| GitHub Actions Production Migration (`production-migration` environment in `.github/workflows/neon-production-migration.yml`) | `secrets.PRODUCTION_MIGRATION_DATABASE_URL` | Required in `production-migration` environment | Direct (non-`-pooler`) PostgreSQL 16+ administrative (`neondb_owner`) connection string for the Neon `production` branch (`?sslmode=require`); never accepted as a workflow input |
| GitHub Actions Production Migration (`production-migration` environment in `.github/workflows/neon-production-migration.yml`) | `vars.NEON_PRODUCTION_BRANCH_ID` | Required in repository or `production-migration` environment | Authoritative Neon branch ID (`br-...`) of the `production` branch in project `wispy-cell-45340306`, verified against the Neon API response |

---

## 4. Ephemeral CI / PR databases vs. persistent production storage

It is essential to distinguish the temporary databases used in automated
workflows from a persistent production database:

| Environment | How it is provisioned | Lifecycle & persistence | Connected to a deployed backend? |
|---|---|---|---|
| **Local / CI PostgreSQL 16 test instances** (`src/server/postgres-integration.test.ts`, `.github/workflows/postgres-ci.yml`) | Local on-disk `initdb`/`pg_ctl` PostgreSQL 16.16 cluster during `npm test`, plus the `postgres:16` Docker service container in GitHub Actions | **Ephemeral**: created for the test run and destroyed immediately when the test suite or CI job finishes | **No** — used strictly for automated integration verification of DDL, triggers, `SECURITY DEFINER` functions, and API handlers |
| **Neon temporary PR branches** (`.github/workflows/neon-workflow.yml`) | Provisioned in Neon via `neondatabase/create-branch-action@v6` (`preview/pr-<number>-<head_ref>`) when a PR is opened, reopened, or updated | **Temporary (14-day TTL)**: deleted automatically by `neondatabase/delete-branch-action@v3` when the PR closes, or after 14 days via `expires_at` | **No** — isolated preview branches per PR; not connected to a deployed Node.js backend or production archive |
| **Persistent production database** *(Neon `production` branch, project `wispy-cell-45340306`)* | Neon `production` PostgreSQL 16 branch initialized via `.github/workflows/neon-production-migration.yml` (`0001_oracle_ledger_v1_10.sql`, §2.5 security audit verified) | **Persistent append-only ledger**: retains official predictions (`demo: false`), event chains, and idempotency keys indefinitely | **Connected** — the Render Web Service (`https://the-oracle-wiq1.onrender.com`) connects at runtime via `DATABASE_URL` as the restricted `oracle_app` role (`src/server/index.ts`, verified by `verifyRuntimeDatabaseRole()`) |

---

## 5. Neon GitHub Actions integration (`.github/workflows/neon-workflow.yml`)

Pull requests automatically provision and clean up isolated temporary PostgreSQL
branches in Neon via `.github/workflows/neon-workflow.yml`, while
`.github/workflows/postgres-ci.yml` runs the repository validation, typecheck,
build, and PostgreSQL 16 integration suite.

### Required GitHub Actions settings

| Type | Name | Description |
|---|---|---|
| Repository variable | `NEON_PROJECT_ID` | Neon project identifier (referenced via `${{ vars.NEON_PROJECT_ID }}`) |
| Repository secret | `NEON_API_KEY` | Neon API key (referenced via `${{ secrets.NEON_API_KEY }}`; never logged or committed) |
| Repository secret | `ORACLE_APP_PASSWORD` | Strong password (>= 60 bits of entropy) assigned to the restricted `oracle_app` runtime role during `npm run db:migrate` on the PR preview branch |

### Workflow lifecycle and guarantees

- **Branch creation / reuse & safe migration (`opened`, `reopened`, `synchronize`)**:
  - Computes an RFC 3339 UTC timestamp 14 days in the future
    (`date -u --date '+14 days' +'%Y-%m-%dT%H:%M:%SZ'`) and passes it as
    `expires_at` to `neondatabase/create-branch-action@v6`.
  - Creates (or reuses on `synchronize` / `reopened`) a branch named
    `preview/pr-<number>-<head_ref>`.
  - Masks sensitive step outputs (`password`, `db_url`, `db_url_pooled`) in the
    runner log stream via `::add-mask::` and exposes only non-sensitive job
    outputs (`branch_id`, `created`, `db_host`, `db_host_pooled`) bound directly
    to `steps.create_neon_branch.outputs.*`.
  - Installs Node.js 22 (`npm ci`) and runs `npm run db:migrate` against the
    temporary `preview/pr-<number>-<head_ref>` branch using exclusively the
    direct `steps.create_neon_branch.outputs.db_url` as `MIGRATION_DATABASE_URL`,
    `secrets.NEON_API_KEY` for control-plane branch verification, and
    `secrets.ORACLE_APP_PASSWORD` for `oracle_app` provisioning and live login
    verification. Aborts immediately if `ORACLE_APP_PASSWORD` is missing, if the
    endpoint is pooled, or if the target branch is not a verified `preview/pr-*`
    branch.
- **Branch deletion (`closed`)**:
  - Deletes `preview/pr-<number>-<head_ref>` via
    `neondatabase/delete-branch-action@v3` when the pull request is closed or
    merged. If deletion is skipped for any reason, the 14-day `expires_at` TTL
    guarantees automatic cleanup in Neon.

---

## 6. Official Production Migration Protocol v1.0 (`.github/workflows/neon-production-migration.yml`)

Ordinary migration invocations (`npm run db:migrate`) **always reject**
`production`, `main`, `default`, `primary`, and `protected` Neon branches by
default. Applying `0001_oracle_ledger_v1_10.sql` to the Neon `production` branch
is restricted to a dedicated, manually dispatched (`workflow_dispatch` only) and
fail-closed workflow: `.github/workflows/neon-production-migration.yml`.

### Required one-time setup in GitHub (`Settings → Environments`)

1. Create a dedicated GitHub Environment named **`production-migration`** (optionally
   with required reviewers and a deployment branch restriction to `main` only).
2. Configure the following secret inside the **`production-migration`**
   environment:
   - **`PRODUCTION_MIGRATION_DATABASE_URL`**: Direct (non-`-pooler`) PostgreSQL
     16+ connection URI for `neondb_owner` on the Neon `production` branch
     (`postgresql://neondb_owner:<password>@ep-<prod-endpoint>.<region>.aws.neon.tech/neondb?sslmode=require`).
     This connection string is **never** accepted as a workflow input and must
     never be placed in runtime `DATABASE_URL`.
3. Ensure the following repository/environment variables and secrets are present:
   - Variable **`NEON_PROJECT_ID`**: `wispy-cell-45340306` (must match `.neon`).
   - Variable **`NEON_PRODUCTION_BRANCH_ID`**: The exact Neon branch ID
     (`br-...`) of the `production` branch (obtainable via
     `neon branches list --project-id wispy-cell-45340306`).
   - Secret **`NEON_API_KEY`**: Neon API key used for authoritative control-plane
     verification of the endpoint and branch.
   - Secret **`ORACLE_APP_PASSWORD`**: Strong password (>= 60 bits of entropy)
     provisioned for the restricted `oracle_app` runtime role.

### Manual execution procedure

1. In GitHub, open **Actions → Official Production Migration Protocol v1.0 (Neon)**.
2. Select **Run workflow** on branch **`main`**.
3. Enter the required inputs:
   - `confirm_production`: Type **`APPLY_PRODUCTION_MIGRATION`** (exact match).
   - `expected_branch`: **`production`** (exact match).
4. Click **Run workflow** and approve the **`production-migration`** environment
   gate if required reviewers are configured.

### Mandatory fail-closed verification gates enforced on the production path

The workflow and `verifyMigrationTargetIdentity()` abort before any DDL
statement if **any** of the following checks fails:

1. **Dedicated CLI flags required (never environment variables alone)**:
   Requires `--allow-production-migration` and
   `--confirm-production APPLY_PRODUCTION_MIGRATION` on the CLI. Setting
   environment variables without the CLI flags is ignored and rejected.
2. **Manual `workflow_dispatch` on `main` only**: Rejects any execution not
   triggered via `workflow_dispatch` on `refs/heads/main`.
3. **Exact branch name (`production`) and exact branch ID (`br-...`)**:
   Requires `--expected-branch production` and requires `--expected-branch-id`
   and `--production-branch-id` (`NEON_PRODUCTION_BRANCH_ID`) to be valid
   `br-...` identifiers that match each other.
4. **Exact project ID match across `.neon`, `NEON_PROJECT_ID`, and server GUC**:
   Requires `--expected-project-id` (`NEON_PROJECT_ID`), `.neon` (`projectId`),
   the Neon API response, and the PostgreSQL `neon.project_id` GUC (when
   present) to match `wispy-cell-45340306`.
5. **Direct (unpooled) Neon SSL endpoint**: Rejects `-pooler` hostnames,
   `pgbouncer=true`, non-SSL URLs, and non-Neon / loopback hosts.
6. **Authoritative Neon API verification required (GUC-only fallback forbidden)**:
   Requires `NEON_API_KEY` and a live Neon API v2 verification confirming that:
   - The connected `ep-...` endpoint belongs to the exact expected
     `NEON_PRODUCTION_BRANCH_ID`;
   - The branch name in Neon is `'production'`; and
   - The branch is marked `default: true` or `primary: true` in Neon.
   The GUC-only fallback (`neon-server-guc`) and local CLI fallback are
   strictly forbidden on the production path.
7. **Exact production migration role (`neondb_owner`)**: Requires both
   `CURRENT_USER` and `SESSION_USER` (and the connection URI user) to be
   exactly `neondb_owner`, rejecting `oracle_app`, `oracle_migrator`, and any
   other administrative role before executing DDL or transmitting
   `ORACLE_APP_PASSWORD`.
8. **Password-safe role provisioning, transactional DDL, and §2.5 audit**:
   Verifies safe server logging settings before transmitting
   `ORACLE_APP_PASSWORD` as a `$1` bind parameter, applies
   `0001_oracle_ledger_v1_10.sql` inside `BEGIN ... COMMIT`, runs
   `runLedgerSecurityAudit()` (requiring 0 violations), and verifies a live TCP
   login as `oracle_app` with `DATABASE_URL` unset.

