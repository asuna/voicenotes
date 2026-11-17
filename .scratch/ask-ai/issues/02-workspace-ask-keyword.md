# 02 — Workspace ask with keyword retrieval

Status: resolved

## What

`POST /api/ask` answers across the whole workspace. The default retrieval mode
is keyword: rank sessions by term hits in the existing `voice_session_search`
projection (title weighs 3, note 2, transcript 1), then read authoritative
content for the top candidates and select transcript windows / note paragraphs.
With no matching terms, fall back to the most recent sessions.

CJK questions are split into bigrams; Latin into words. Stopwords are dropped
and terms are capped.

## Acceptance

- [x] Sources can span several sessions and carry session titles.
- [x] A question whose terms only appear in a session title still finds it.
- [x] No transcribed content → `no_content` error event.
- [x] No extra tables or infrastructure needed.
