# Voice Notes (语音摘要)

A self-hosted workspace-based product that turns uploaded spoken-media recordings
into editable transcripts and notes that can be shared safely. See
`DESIGN.md` for architecture, `CONTEXT.md` for domain vocabulary, and
`.scratch/voice-notes-mvp/` for the spec and implementation tickets.

## Repository layout

```
apps/
  api/      Fastify HTTP API (sessions, init, uploads, processing, …)
  web/      Next.js App Router web module (proxies /api to the API)
  worker/   BullMQ worker (processing stages, housekeeping)
packages/
  domain/   Pure shared domain module (rules, state machines, stable errors)
  db/       Drizzle schema + SQL migrations (single migrate task)
  queue/    Queue topology and job payload contracts
  testing/  Test containers + HTTP client used by the test suites
e2e/        Playwright tests driving the deployed app (main test seam)
docker/     Dockerfiles (api/worker share one image; web builds Next.js)
```

## Development

Requirements: Node 22+ (25 used), pnpm 12 (via `npm i -g pnpm`), Docker.

```bash
pnpm install
pnpm typecheck          # all packages
pnpm test               # domain + API suites (boots real Postgres/Redis via testcontainers)
pnpm test:e2e           # Playwright against a locally booted production stack
```

Run services locally:

```bash
pnpm --filter @voicenotes/db migrate
pnpm --filter @voicenotes/api dev      # :8080
pnpm --filter @voicenotes/worker dev   # :8082
pnpm --filter @voicenotes/web dev      # :3000 (API_INTERNAL_URL=http://localhost:8080)
```

## Deployment (Docker Compose)

```bash
cp .env.example .env   # adjust ports and the PostgreSQL password
docker compose up -d --build
```

Services: `web` (:3000), `api` (:8080), `worker`, `postgres`, `redis`, plus a
one-shot `migrate` task that runs before the API starts. All five long-running
services expose liveness/readiness healthchecks; `migrate` must complete
successfully before the API boots.

First visit: `http://localhost:3000` redirects to the one-time initialization
page. The initializer becomes the single User, System Administrator, and owner
of the Personal Workspace. Later visits go straight to login.

When serving over HTTPS (e.g. behind Caddy), set `VN_COOKIE_SECURE=true` and
`VN_TRUST_PROXY=true` in `.env`.

## Google sign-in (optional)

Set `VN_GOOGLE_CLIENT_ID` / `VN_GOOGLE_CLIENT_SECRET` in `.env`, or save the same
pair in **System administration → Users**, where the page also shows the redirect
URI to register in the Google console. A saved pair overrides the environment;
clearing it falls back again. The login page only shows the Google button once
credentials resolve. See `docs/google-sign-in.md` for the console steps, the
account-linking rules and the failure codes.

## Diagnosing provider calls

A failed provider call surfaces as a stable error code plus a short message in
the session and in **System administration → Runtime logs**. Those rows
deliberately hold no provider text. To see what the provider actually answered,
switch on **System administration → System → Provider diagnostics**, or start the
API and worker with `VN_DEBUG_PROVIDER=true` (e.g. in `.env`), and read the
container output. The stored switch wins; while none is saved the environment
variable decides. The API follows a saved switch at once, the worker within about
five seconds — neither needs a restart — and the panel's *follow the environment*
button drops the override again.

Each call then logs one JSON line: `provider_response_ok`,
`provider_response_error` (with a redacted, 2 000-character excerpt of the
failure body), `provider_call_failed` (the network code), or
`provider_body_unreadable` / `provider_body_unexpected` when a 200 response
could not be used. Key-shaped strings are redacted and signed query values
masked; excerpts never reach the database, the UI or an error message, and
nothing is logged while the switch is off.

## Reset a User password

Run the reset from the API container. The new password is read from stdin (not a command-line argument), and all of the user's active sessions are revoked:

```bash
read -rsp "New password: " VN_NEW_PASSWORD; echo
printf '%s' "$VN_NEW_PASSWORD" | docker compose exec -T api pnpm --filter @voicenotes/api reset-password -- user@example.com
unset VN_NEW_PASSWORD
```

The password must be 10–200 characters. Set `DATABASE_URL` when running the command outside Docker Compose.

## Conventions

- All content is workspace-scoped; every resource query matches resource ID and
  `workspace_id` together.
- Stable error codes live in `@voicenotes/domain` (`ErrorCode`); clients branch
  on codes, never message text.
- State-changing API requests require the double-submit CSRF token (`vn_csrf`
  cookie + `x-csrf-token` header).
- Migrations run as a single explicit task (`pnpm --filter @voicenotes/db migrate`);
  never from multiple replicas concurrently.
- The default test suite never contacts real providers and never uses fixed
  ports or a developer database.

## Release notes (MVP)

**Included**: single-login user + Personal Workspace; resumable chunked
uploads (2 GB / 6 h caps); OpenAI, ElevenLabs, and Microsoft MAI-Transcribe-2 transcription; OpenAI +
OpenAI-compatible notes; transcript revision with stale-note detection; note
preview regeneration; action items; full-text search + workspace tags;
read-only shares (password/expiry/revocation); markdown/transcript/print-pdf
exports; retention policies + 30-day recycle bin; in-app notifications +
SMTP-gated email; admin health/usage/audit surface; Docker Compose deployment
with optional Caddy HTTPS.

**Explicitly excluded (first release)**: multiple login users and public
signup; team workspaces/invitations; S3-compatible MediaStore (local volume
only); local speech recognition; public API/external tokens; browser recording,
real-time captions, meeting bots; segment splitting/manual timeline editing;
billing/quota enforcement; enterprise OIDC/SAML. See the spec's
"Out of Scope" for the full list.
