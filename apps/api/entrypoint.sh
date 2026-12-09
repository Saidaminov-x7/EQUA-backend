#!/bin/sh
set -eu
: "${DATABASE_URL:?DATABASE_URL must point to the new EQUA PostgreSQL database}"
cd "$(dirname "$0")/../.."
pnpm --filter api prisma:deploy
exec node ./apps/api/dist/server.js
