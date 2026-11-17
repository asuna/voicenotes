---
'voicenotes': minor
---

Add Ask AI: grounded, cited question answering for a single voice session and
for the whole workspace.

- Session **Ask AI** tab answers from that session's transcript and note; source
  chips seek the shared player.
- New `/ask` workspace page treats every transcript and note as a knowledge
  base. Retrieval defaults to keyword search; Settings → Workspace can switch to
  vector retrieval (new Embeddings provider capability, pgvector-backed index,
  lazy indexing, rebuild action).
- Both endpoints stream server-sent events (`status`, `sources`, `delta`,
  `done`/`error`) and cite numbered passages; answers are never persisted.

Compose now uses the `pgvector/pgvector:pg17` image (same PostgreSQL 17 major).
Stock PostgreSQL deployments still migrate and run keyword mode; vector mode
reports that the extension is unavailable.
