# Genzify

Multi-vendor marketplace built as a modular monolith with separate API, worker, and MCP server entrypoints, backed by PostgreSQL (`pgvector` + `pg_trgm`), Redis/BullMQ, S3-compatible storage, Razorpay (test mode), and Gemini API.

## Local Setup

1. Copy `.env.example` to `.env` and fill in secrets.
2. Start infrastructure services:
   ```bash
   docker compose -f docker/docker-compose.yml up -d
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Build packages and apply database migrations:
   ```bash
   npm run build
   npm run db:migrate
   ```
5. Start the API server:
   ```bash
   npm run dev:api
   ```

## Commands
- `npm run lint` - ESLint across workspace
- `npm run typecheck` - TypeScript checks across workspace
- `npm run build` - Compile workspace packages
- `npm test` - Run Vitest unit & integration suites
- `npm run db:generate` - Generate versioned Drizzle migrations
- `npm run db:migrate` - Apply pending Drizzle migrations

## Design System
See [docs/design-system.md](docs/design-system.md).
