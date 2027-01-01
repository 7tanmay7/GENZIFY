# Genzify

Multi-vendor marketplace built as a modular monolith with separate API, worker, and MCP server entrypoints, backed by PostgreSQL (`pgvector` + `pg_trgm`), Redis/BullMQ, S3-compatible storage, Razorpay (test mode), and Gemini API.

## Architecture
- `apps/web` — Next.js 16.5.3 (App Router, Turbopack), Tailwind CSS v4, Inter, Lucide icons, TanStack Query.
- `apps/api` — Fastify 5.12.10 stateless HTTP API (`src/server.ts`) and standalone MCP server (`src/mcp.ts`).
- `packages/db` — Drizzle ORM schema (41 tables), versioned SQL migrations, and 40 sample FAQs.
- `packages/shared` — Integer paise/GST helpers, typed errors, cursor pagination (max 50), Indian ID validators, permissions.
- `tests/load/genzify-k6.js` — k6 load test script targeting 2,000 concurrent users.
- `scripts/backup.sh` & `scripts/restore-test.sh` — PostgreSQL backup and restore drill scripts.

## Quick Start
1. Copy `.env.example` to `.env` and fill in secrets (production enforces unique strong secrets).
2. Start local Postgres (`pgvector`), Redis, MinIO, and Mailpit:
   ```bash
   npm run docker:up
   ```
3. Install dependencies, build, migrate, and run tests:
   ```bash
   npm install
   npm run build
   npm run db:migrate
   npm test
   ```
4. Start the API (`:4000`) and Web app (`:3000`):
   ```bash
   npm run dev:api
   npm --workspace @genzify/web run dev
   ```

## Environment Variables
See [.env.example](.env.example) for the complete list (`DATABASE_URL`, `REDIS_URL`, `JWT_*`, `CSRF_SECRET`, `BANK_ENCRYPTION_KEY_BASE64`, `S3_*`, `SMTP_*`, `RAZORPAY_*`, `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-2`, `CHAT_DAILY_COST_CAP_USD`).

## API Surface (`/api/v1`)
- `health`, `auth` (Argon2id, refresh rotation + reuse detection, CSRF, admin TOTP 2FA, DPDP delete), `companies` (resumable onboarding, encrypted bank details, KYC seam, team), `categories`, `uploads` (presigned), `products` (CRUD, max 8 images, live revisions, logged price/stock, CSV import, AI risk flag seam), `admin` (verification, approvals, diff, users, FAQs, audit logs), `search` (FTS + `pg_trgm` + Hinglish synonyms + RRF), `recommendations`, `cart`/`addresses`/`checkout`/`orders`/`reviews`/`wishlist`/`notifications`, `webhooks/razorpay`, and `chat`.
- OpenAPI 3.1 JSON: `GET /api/v1/openapi.json` (Swagger UI at `/api/v1/docs` outside production).

## Verification Commands
- `npm run build` — Build all 4 workspaces
- `npm run typecheck` — Strict TypeScript checks across all 4 workspaces
- `npm run lint` — ESLint across monorepo
- `npm test` — Vitest unit, security, concurrency, and real PostgreSQL/PGlite integration tests
- `k6 run tests/load/genzify-k6.js` — Load test against a running seeded deployment

## Design System
See [docs/design-system.md](docs/design-system.md).
