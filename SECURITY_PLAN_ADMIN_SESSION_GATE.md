# Admin pre-auth gate plan

**Status:** Vercel-direct topology confirmed; implementation and production edge change await owner approval  
**Prepared:** 2026-11-26  
**Scope:** validate the existing admin refresh-cookie session without rotating it, then prevent protected SPA routes from serving `index.html` to anonymous requests.

## Verified current behavior

- The owner confirmed the admin host points directly to Vercel. The admin repository builds a Vite static SPA and its `vercel.json` rewrites non-asset routes to `/index.html`. Nginx is not on the admin request path; do not apply an Nginx `auth_request` block to this deployment.
- The admin frontend calls the backend through same-origin `/api/backend/*`; Vercel rewrites this prefix to the Railway API. The refresh cookie is HttpOnly. Access tokens are held only in the SPA's memory.
- `GET /auth/me` needs the in-memory bearer token and cannot serve as a pre-SPA edge check.
- `POST /auth/refresh` is unsuitable for `auth_request`: it validates JWT/blacklist/session/account state, Argon2-verifies the token, rotates it, writes session state, and sets a replacement cookie.

## Proposed API behavior (not implemented)

Add `GET /auth/session-check` with an empty success body:

- `200` only when the HttpOnly refresh cookie is the current valid credential for an active, unexpired session and the account is not blocked/deleted.
- `401` for missing, invalid, expired, blacklisted, revoked, or superseded credentials; `403` for a blocked/deleted account.
- `Cache-Control: no-store`; no token or user data in the body; never log cookie/token values; never set/clear a cookie or update Prisma rows.
- Validate the exact current refresh token. The current session table stores an Argon2 hash, so exact token comparison uses `argon2.verify`, which is CPU-expensive. Do not replace this with signature-only JWT verification: that would fail to detect a rotated token. Benchmark the check before edge activation; if its cost is too high, design a separately reviewed fast verifier that preserves rotation/revocation semantics.
- Tests must cover valid and each denied state, empty response/no `Set-Cookie`, and zero Prisma writes. Exercise the endpoint through the app's normal auth registration and rate-limit configuration.

## Proposed Vercel Routing Middleware design (plan only; not implemented)

Vercel documents Routing Middleware as running before a response is processed and supports any framework. For this Vite static SPA, a root `middleware.ts` can be evaluated as the Vercel-native edge gate, with a matcher that excludes `/login`, `/assets/*`, `/brand/*`, `/robots.txt`, `/api/backend/*`, and other explicitly required public static files. All remaining document routes should call the backend session-check URL using the incoming cookie, then either continue to the static asset resolution or redirect to `/login`. Fail closed if the check is unavailable, and mark the middleware/session-check result non-cacheable. See [Vercel Routing Middleware](https://vercel.com/docs/routing-middleware) and [Getting Started](https://vercel.com/docs/routing-middleware/getting-started).

This is only a candidate design. Before implementation, validate the middleware matcher/build output with a Vercel preview; confirm runtime env-var availability, forwarding of the exact HttpOnly cookie, timeout/error behavior, and that public login assets and auth API requests remain outside the protected matcher. Do not put the backend endpoint URL or credentials in client code. Do not deploy or enable the production matcher without owner approval.

## Verification before activation

1. Confirm Vercel project ownership/settings and test the candidate Routing Middleware only on a preview deployment. The owner has confirmed the admin host is Vercel-direct, so `nginx -T`/`nginx -V` are not relevant to this request path.
2. Run API unit/integration tests for the endpoint and measure its CPU/latency using synthetic valid/invalid sessions. Include burst behavior representative of page navigations; do not send load to production.
3. In staging, verify anonymous `/` and protected SPA paths redirect without returning the app shell; `/login`, its required assets, `robots.txt`, and auth API requests remain usable; a valid admin cookie can load a protected route; revoked/blocked sessions are denied; protected HTML is not cached.
4. Confirm the preview behavior and rollback, then obtain separate approval before enabling middleware on production. No production deployment is approved by this plan.

## Rollback

Disable/remove only the new Vercel middleware matcher or middleware file and restore the prior SPA fallback through the Vercel deployment process. Confirm anonymous `/login` still loads. The backend check endpoint (if later deployed) is read-only and can remain unused during rollback.
