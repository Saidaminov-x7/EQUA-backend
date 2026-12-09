# EQUA backend

Fastify + Prisma API for the EQUA Personal OS. This repository is a pnpm workspace. PostgreSQL stores personal data; Redis supports authentication and rate limiting.

## Local development

1. Install Node.js 22+ and pnpm 9+.
2. Copy `.env.example` to `.env` and use a new PostgreSQL database for EQUA.
3. Run `pnpm install --frozen-lockfile`.
4. Run `pnpm prisma:deploy` and `pnpm prisma:generate`.
5. Run `pnpm dev`.

## Checks

- `npm run build`
- `npm run check`
- `npm run test`

## API

Authenticated personal endpoints under `/api/v1`: goals, tasks, projects, habits, ideas, notes, calendar and time-entries. Habits also support check-ins. `/analytics/overview` returns personal metrics and upcoming reminders. Existing authentication, staff/security administration, media, audit logs and AI knowledge routes remain available.

## Migrations

Historical migrations are preserved. `prisma/migrations/20261208000200_equa_personal_os` removes the legacy domain and adds the EQUA tables. Deploy against a new EQUA PostgreSQL database. The remote-only `20261208000100_init` migration was excluded because it recreated `User` after the retained local migration history.
