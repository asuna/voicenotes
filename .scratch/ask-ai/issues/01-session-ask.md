# 01 — Session ask with timed citations

Status: resolved

## What

`POST /api/sessions/:id/ask` answers a question from one session's transcript
and note. It returns numbered sources (transcript windows with start/end times,
note paragraphs) and streams the answer over SSE. All sources belong to the
requested session; the session must exist in the active workspace.

## How

- `buildSessionAskContext` loads authoritative content (not the search
  projection) and picks note paragraphs plus transcript windows. Windows are
  term-ranked, with head/tail and evenly spaced coverage for broad questions.
- The system prompt forbids outside knowledge and requires `[n]` citations.
- Optional `history` keeps multi-turn context without persisting anything.

## Acceptance

- [x] SSE order is `status` → `sources` → `delta…` → `done`.
- [x] Sources carry `kind`, session id/title, timestamps, excerpt.
- [x] 404 for a session outside the workspace; 401 unauthenticated.
- [x] Tests cover the stream and citation shape.
