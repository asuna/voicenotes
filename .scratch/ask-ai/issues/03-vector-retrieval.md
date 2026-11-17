# 03 — Optional vector retrieval

Status: resolved

## What

Workspace owners/admins can switch `ask_retrieval_mode` to `vector`. That mode:

- requires the independently resolved **embedding** provider capability;
- chunks notes and transcripts into ~900-character windows;
- stores vectors in `ask_chunks` (pgvector, untyped dimension, no ANN index —
  brute force is fine at self-hosted scale);
- builds the index lazily on ask, budgeted to 1 800 chunks per request, newest
  sessions first, with an `indexing` SSE status;
- rebuilds a session when transcript revision, note version, or
  provider/model changes (fingerprint);
- drops and rebuilds on `POST /api/workspace/ask-reindex`;
- moves its chunks with the session when the session changes workspace, so the
  source workspace cannot retrieve the moved content;
- creates `ask_chunks` lazily if the database gained pgvector after migrating
  (upgrade from a stock PostgreSQL image).

## Deployment

The migration creates the table only when `pg_available_extensions` has
`vector`, so keyword-only deployments on stock PostgreSQL still migrate. Compose
and test containers now use `pgvector/pgvector:pg17` (same PostgreSQL 17 major).

## Acceptance

- [x] Index built on first vector ask; second ask reuses it.
- [x] Reindex clears rows; next ask rebuilds.
- [x] `vector_unavailable` when the extension/table is missing.
- [x] Missing embedding provider yields a readable SSE error.
