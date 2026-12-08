# EQUA Backend

Private API for EQUA Personal OS.

## Stack
- Node.js + TypeScript
- Fastify
- Zod validation
- PostgreSQL + Prisma
- Helmet, CORS allowlist and rate limiting

## Local development
1. Copy `.env.example` to `.env` and set `DATABASE_URL` and `SESSION_SECRET`.
2. Install dependencies with `npm install`.
3. Generate Prisma client: `npm run db:generate`.
4. Apply schema: `npm run db:push`.
5. Start API: `npm run dev`.

Health endpoint: `GET /health`.
API base: `GET /api/v1`.

## Architecture
The browser talks to the Vercel-hosted Next.js BFF. The BFF calls this Railway-hosted API. PostgreSQL is private to the backend. Do not expose database credentials or the backend service secret to browser code.

## Security
- Configure the exact production frontend origin in `FRONTEND_ORIGIN`.
- Keep secrets in deployment environment variables, never in Git.
- Add authenticated routes only after session and CSRF protections are implemented and tested.