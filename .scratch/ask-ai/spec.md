# Ask AI: transcript and workspace question answering

Status: resolved
Type: task

## Goal

Add a grounded "ask AI" surface in two places:

1. **Session ask** — questions about one voice session, answered only from that
   session's transcript and note, with timestamped citations that seek the
   player.
2. **Workspace ask** — questions across the whole workspace, treating every
   transcript and note as a knowledge base. Answers cite the sessions they came
   from.

Answers are generated only from retrieved passages, cite them as `[n]`, and are
never persisted. The provider used for answering is the workspace's effective
summary provider; no new user-visible domain content is written.

## Retrieval modes

Workspace ask has a per-workspace **Retrieval Mode** setting (owner/admin only):

- `keyword` (default) — ranks sessions through the existing
  `voice_session_search` projection (title > note > transcript term hits) and
  falls back to recent sessions when nothing matches. No extra infrastructure.
- `vector` — chunks transcripts and notes, embeds them through an independently
  configured **embedding** provider capability, and ranks chunks by cosine
  distance in `ask_chunks`. Requires pgvector. The index is built lazily on the
  first ask (budgeted, newest sessions first) and rebuilds when the transcript
  revision, note version, or embedding model changes.

Keyword mode must keep working on a stock PostgreSQL image; the migration
creates `ask_chunks` only when the `vector` extension is available, and vector
mode reports `vector_unavailable` otherwise.

## Transport

Both endpoints are `POST` and stream **server-sent events**:

- `status` — `retrieving` / `indexing`
- `sources` — mode + numbered passages (kind, session, title, timestamps,
  excerpt)
- `delta` — answer text as it arrives
- `done`, or `error` with a stable code

Pre-stream failures (missing provider, unknown session, invalid body) stay
normal JSON errors. Once the socket is hijacked, failures become `error` events.

## Scope

In: session ask, workspace ask (keyword + vector), workspace retrieval setting,
embedding provider capability, session Ask tab, `/ask` page, sidebar entry,
settings panel, OpenAPI docs, API tests, i18n.

Out: persisted conversation history, streaming of citations mid-answer, shared
session ask (share pages stay read-only), reranking, per-session index toggle.

## Acceptance

- [x] `POST /api/sessions/:id/ask` and `POST /api/ask` stream sources + answer.
- [x] `GET/PUT /api/workspace/ask-settings`, `POST /api/workspace/ask-reindex`.
- [x] Keyword retrieval ranks sessions via the search projection; recent
      sessions are the fallback.
- [x] Vector retrieval indexes lazily, reuses the index, and can be dropped.
- [x] Missing summary/embedding provider and `no_content` return stable codes.
- [x] Web: session Ask tab, `/ask` page, sidebar entries, settings panel,
      streaming chat with citation chips (session citations seek the player).
- [x] `pnpm typecheck`, API tests, and `next build` pass.
