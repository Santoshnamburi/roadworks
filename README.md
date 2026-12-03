# Contractor Grievance Redressal with SLA & Escalation

A **production-ready reference implementation** of a full-stack case study for campus
hiring at Rodic Consultants. Contractors raise grievances against road-infrastructure
packages; the system routes them to officers, tracks **working-day (IST) SLA**,
**pauses the clock** while awaiting the contractor, **escalates automatically** when
deadlines pass, and enforces strict **RBAC + tenant isolation** with a full audit
trail.

> Built to run for real, not as a demo: correct SLA engine, idempotent & replica-safe
> escalation, hardened security, observability, migrations, and a comprehensive test
> suite (unit + integration + E2E) runnable with one command.

---

## 1. Architecture

```
┌────────────┐   /api/*    ┌────────────────────────────────────────────┐
│  React SPA │ ───────────► │  Express + TypeScript API  (port 4000)    │
│  (Vite)    │ ◄─────────── │  RBAC · tenant isolation · validation    │
└────────────┘   /api/*    └───────────────┬────────────────────────────┘
                                           │
              ┌────────────────────────────┼───────────────────────────┐
              ▼                            ▼                            ▼
     ┌──────────────┐            ┌──────────────────┐        ┌──────────────────┐
     │  PostgreSQL  │            │  Redis (optional)│        │ Background worker │
     │  (schema +  │            │ rate-limit/cache │        │ escalation +      │
     │   migrations)│            └──────────────────┘        │ outbox dispatch   │
     └──────────────┘                                   └──────────────────┘
```

**Stack.** React 18 + Vite (UI) · Node.js 20 + TypeScript + Express (API) ·
PostgreSQL (production DB) · Knex (migrations + query builder) · Redis (optional,
rate-limiting/cache) · Docker + Docker Compose · GitHub Actions (CI).

The same **Knex migrations** and the same **domain engine** run against PostgreSQL
(production/docker) and SQLite (tests/zero-dependency local runs), so there is no
"works on my machine" drift between environments.

### Key design decisions

- **SLA engine is pure & deterministic.** All working-day math lives in
  `packages/api/src/domain/` (`calendar.ts`, `sla.ts`) — no DB, no clock reads. The
  "now" and the holiday calendar are inputs, which makes the engine fully unit-testable
  and identical everywhere.
- **Escalation is idempotent, restart-safe, and replica-safe.** Every escalation is
  guarded by an `INSERT … ON CONFLICT DO NOTHING` into `idempotency_keys`
  (`UNIQUE(grievance_id, action)`), executed in the **same transaction** as the
  grievance update. The unique index is the arbiter: concurrent workers / re-runs after
  a crash race on the insert and exactly one wins. This is the
  *at-least-once delivery + idempotency key* pattern.
- **Routing is snapshotted.** The routing decision (officers for each level) is copied
  onto the grievance at creation. Later edits to the routing table affect only new
  grievances — exactly as specified.
- **Private notes are isolated at the query layer.** Contractor-facing reads and
  exports are built from a role-aware projection that strips internal notes and
  internal attachments entirely (and return `404` for internal attachments so existence
  is never leaked).

---

## 2. Database schema

Managed with **Knex migrations** (`packages/api/src/db/migrations/`), applied by a
deterministic Flyway-style runner (`knex_migrations_rodic` table). Reproducible from a
clean DB via `npm run migrate`.

| Table | Purpose |
|---|---|
| `users`, `companies`, `refresh_tokens` | Auth, RBAC roles, JWT refresh rotation |
| `packages` | Road packages (contracts) |
| `holidays` | IST holiday calendar (working-day engine input) |
| `routing_rules` | `category + package → officer` per level |
| `leave_records` | Officer leave + named alternate (Variant D) |
| `grievances` | Core entity + routing snapshot + SLA state |
| `grievance_messages` | Public conversation thread |
| `notes` | **Internal** officer notes (private) |
| `attachments` | Files with `visibility` (`public`/`internal`) |
| `grievance_links` | Duplicate-link provenance |
| `notifications` | Durable outbox (in-app + email, retriable, dead-letter) |
| `audit_log` | Append-only change trail (DB triggers block UPDATE/DELETE) |
| `idempotency_keys` | Escalation/auto-close idempotency (`UNIQUE(grievance_id, action)`) |
| `app_settings` | Variant toggles + settings |
| `system_clock` | Test clock (dev) |
| `grievance_ratings` | Contractor satisfaction at closure (stretch) |

**Constraints & indexes.** Foreign keys, uniqueness (`reference`, `uq_idempotency`,
`uq_grievance_links`), `CHECK` constraints on status/category/role/visibility, and
indexes for the worker scan (`status, sla_deadline_at`), tenant dashboard
(`company_id, status`), duplicate lookup (`package_id, category`), and officer queue
(`officer_id, status`).

**Audit immutability.** Database triggers (`RAISE EXCEPTION` on Postgres,
`RAISE(ABORT)` on SQLite) reject any `UPDATE`/`DELETE` on `audit_log` at the engine
level. There is no application code path that mutates it.

**Retention.** Closed grievances remain queryable; a documented archival story is to
`pg_dump`/snapshot closed records older than the retention window (see §6).

---

## 3. Running locally

### Option A — Docker Compose (Postgres + Redis + API + worker + UI)

```bash
cp .env.example .env          # adjust secrets
docker compose up --build
```

- UI: http://localhost:8080
- API: http://localhost:4000 (health: `/healthz`, `/readyz`, metrics: `/metrics`)

The `seed` service applies migrations and loads sample data before the API starts.

### Option B — No Docker (SQLite, zero external services)

```bash
npm install
cp .env.example .env
# set DB_CLIENT=better-sqlite3, DB_FILE=./data/grievance.sqlite in .env
npm run migrate
npm run seed
npm run dev        # API on :4000, UI on :5173 (proxies /api to the API)
```

### Production mode

```bash
NODE_ENV=production npm run build
NODE_ENV=production node packages/api/dist/server.js        # API
NODE_ENV=production node packages/api/dist/worker/run.js    # worker
# serve packages/web/dist behind nginx (see nginx.conf)
```

Environment-based config lives in `packages/api/src/config.ts`; **no secrets in code**.
All secrets come from the environment / `.env` (which is gitignored).

---

## 4. Demo logins

All demo accounts use the password **`Password@123`**.

| Role | Username | Sees |
|---|---|---|
| Admin | `admin` | Everything + admin screens (users, packages, routing, holidays, leave, test clock, variants, audit) |
| Level 1 Officer (Package Engineer) | `l1.engineer` | Grievances assigned at Level 1, internal notes, dashboard |
| Level 2 Officer (Project Director) | `l2.director` | Escalated grievances at Level 2 |
| Level 3 Officer (Chief Engineer) | `l3.chief` | Escalated grievances at Level 3 |
| Contractor (RoadWorks India) | `contractor.roadworks` | Only their company's grievances |
| Contractor (BridgeBuilders) | `contractor.bridge` | Only their company's grievances |

---

## 5. Toggling the Variants

All four Variants are **switchable at runtime** via the admin UI (**Admin → Variants**)
or the API, and are **enforced server-side**. They are stored in `app_settings`
(default `false`).

```bash
# via API (admin token)
curl -X PUT http://localhost:4000/api/admin/variants \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"variantA_highValueSkip": true, "variantB_workingHours": false}'
```

| Variant | Key | Behaviour |
|---|---|---|
| **A — High-value skip** | `variantA_highValueSkip` | Grievances with amount > **₹25,00,000** skip Level 1 and start at Level 2 |
| **B — Working hours** | `variantB_workingHours` | SLA counted in **working hours (09:30–18:00 IST)** instead of working days |
| **C — Single reopen** | `variantC_singleReopen` | Contractor may reopen **once**; a second dispute goes straight to **Level 3** with a **3-working-day** deadline |
| **D — Officer leave** | `variantD_officerLeave` | Grievances routed to an officer on leave go to their **named alternate**; **both names** recorded in history |

---

## 6. Deployment, backup & rollback

- **Deploy:** build the two images (`Dockerfile.api`, `Dockerfile.web`), push to a
  registry, run on a VM/orchestrator. The API, worker, and Postgres are separate
  containers. Scale the **worker** freely — idempotency keys make concurrent sweeps
  safe.
- **Health:** `/healthz` (liveness), `/readyz` (DB reachable), `/metrics`
  (Prometheus: SLA breaches, escalation counts, queue depth, worker health, error
  rates, outbox depth).
- **Graceful shutdown:** the API and worker handle `SIGTERM`/`SIGINT`.
- **Backup:** `pg_dump` the database (e.g. daily cron) + WAL archiving.
- **Rollback:** restore the latest `pg_dump`; the app is stateless and reads schema
  from migrations. Revert the image tag and redeploy.
- **Observability hooks:** structured logs (pino) with request IDs; a `SENTRY_DSN`
  env var wires error tracking when set.

---

## 7. Testing

One command runs everything (unit + integration + E2E):

```bash
npm test
```

Tests run against **in-memory SQLite** (no Postgres needed) with the **test clock**
enabled, so the full SLA/escalation behaviour is deterministic. Coverage:

1. **Working-day calculator (unit)** — Sundays, 2nd/4th Saturdays closed, 1st/3rd/5th
   Saturdays working, DB holidays, `after 18:00 IST` rollover.
2. **Pause logic (unit/integration)** — pause for N working days shifts the deadline by
   exactly N; original + current deadlines both correct.
3. **Escalation (integration)** — deadline pass → next level → new deadline; after L3 →
   `Breached`.
4. **Idempotency & restart safety (integration/concurrency)** — re-run after restart and
   concurrent calls → exactly one escalation per level.
5. **Private-note isolation (security)** — contractor API/screen/export returns no
   internal notes/attachments; `404`/stripped payloads.
6. **Duplicate detection (integration)** — same contractor/package/category/similar
   subject within 30 days → linked, not duplicated.
7. **Authz (security)** — every endpoint enforces role + company isolation; tampered
   IDs/roles rejected.
8. **Audit immutability (integration)** — no update/delete path; DB triggers reject.
9. **State transitions (integration)** — invalid transitions rejected.
10. **E2E** — the full Section 8 panel scenario through the real API.

The CI pipeline (`.github/workflows/ci.yml`) runs typecheck, build, tests, and builds the
container images on every push.

---

## 8. Assumptions & engineering decisions

Where the brief was ambiguous, these sensible decisions were made (and implemented):

1. **SLA anchor & deadline time.** "Within N working days" is modelled as: the deadline
   is **18:00 IST on the Nth working day**, counting the raise-day as day 0. A grievance
   raised **after 18:00 IST** (or on a non-working day) anchors to the **next working
   day**.
2. **L1 has two stages.** Level 1 has an *acknowledge* deadline (2 working days) and a
   *resolve* deadline (7 working days from creation). L2/L3 have a single *resolve*
   deadline (5 working days from when they receive the grievance). Escalation triggers
   on whichever stage deadline has passed.
3. **Clock pause granularity.** Pause is counted in **whole working days** in the
   half-open IST-day interval `[pause day, reply day)`; the deadline shifts by exactly
   that count. A same-day reply shifts by 0. The **original** deadline (set when the
   stage began) and the **current** deadline (after pauses) are both stored and shown.
4. **Duplicate window** is **30 calendar days**, measured from the server's current
   time (the test clock in dev). Similarity is a case/punctuation-insensitive
   token-Jaccard ratio ≥ 0.8 (exact normalized match always counts). The earlier
   grievance is surfaced and the contractor **links** to it rather than duplicating.
5. **Auto-close** of a `Resolved` grievance with no reply for **10 working days** is
   performed by the same idempotent worker (key `auto_close`).
6. **Reopen window** is **10 working days** from resolution. Without Variant C, multiple
   reopens are allowed within each window; Variant C caps it at one.
7. **Routing fallback.** A rule matches on `(category, package)`; a package-wide
   fallback rule (`category = NULL`) and a global fallback are supported.
8. **Variant D at escalation.** At escalation time the snapshot officer for the target
   level is checked against leave; if on leave, the alternate is used and **both names**
   are written to the audit trail.
9. **Email sending is a stub** (logged). The outbox is production-shaped: durable,
   retriable with bounded attempts, and dead-lettered on repeated failure.
10. **Redis is optional.** When `REDIS_URL` is unset, rate-limiting and cache fall back
    to in-process stores (fine for single-node). Set `REDIS_URL` for shared limits
    across replicas.
11. **Excel export** is emitted as **CSV** (opens directly in Excel/Sheets) built from
    the role-aware projection, so private fields are stripped.
12. **File uploads** are validated by type/size/extension with a magic-byte sniff and
    stored under a random name; downloads are served by row id (no path traversal).

---

## 9. Project layout

```
contractor-grievance-redressal/
├── docker-compose.yml          # Postgres + Redis + API + worker + UI
├── Dockerfile.api / Dockerfile.web
├── nginx.conf                  # SPA + /api reverse proxy
├── .github/workflows/ci.yml
├── packages/
│   ├── api/                    # Express + TS + Knex
│   │   ├── src/
│   │   │   ├── domain/         # pure SLA calendar + engine + routing
│   │   │   ├── db/             # knex client, migrations, seed
│   │   │   ├── services/       # grievances, escalation, outbox, audit, …
│   │   │   ├── worker/         # escalation + dispatcher loops
│   │   │   ├── routes/         # auth, grievances, dashboard, admin, …
│   │   │   ├── middleware/     # auth, rbac, validation, rate-limit, errors
│   │   │   └── utils/          # logger, metrics, errors
│   │   └── tests/              # unit, integration, e2e
│   └── web/                    # React + Vite UI
└── README.md
```

## 10. Hand-off summary

- **Run locally:** `docker compose up --build` (UI on :8080, API on :4000), or
  `npm install && npm run migrate && npm run seed && npm run dev` (SQLite, no Docker).
- **Run in production:** `NODE_ENV=production npm run build`, then run the API
  (`node packages/api/dist/server.js`) and worker (`node packages/api/dist/worker/run.js`)
  as containers against Postgres.
- **Toggle Variants:** Admin → Variants tab, or `PUT /api/admin/variants`.
