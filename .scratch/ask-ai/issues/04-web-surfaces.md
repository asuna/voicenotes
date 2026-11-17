# 04 — Web surfaces

Status: resolved

## What

- Shared `AskChat` client component: streaming transcript of turns, suggestion
  chips when empty, stop button, citation chips, error states, auto-scroll.
- Session detail gains an **Ask AI** tab (before Share). Citations seek the
  shared player when they carry a timestamp.
- `/ask` is a first-class workspace page with a sidebar entry; citations link to
  the source session (transcript or note tab).
- Settings → Workspace gains **Ask AI knowledge base**: retrieval mode, an
  embedding-missing hint, and a rebuild-index action.
- Settings → Providers gains an **Embeddings** capability card.
- All strings are bilingual in `i18n.ts`.

## Acceptance

- [x] Session tab keeps the player mounted and seeks on a citation click.
- [x] `/ask` shows the active retrieval mode and warns when vector has no
      embedding provider.
- [x] Chat is usable with keyboard (Enter sends, Shift+Enter newline).
- [x] `next build` and `pnpm typecheck` pass.
