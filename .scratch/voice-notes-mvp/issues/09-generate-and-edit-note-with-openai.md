# 09: 使用 OpenAI 生成并编辑 Note

**What to build:** Transcript 完成后，系统可通过 OpenAI Summary Provider 自动生成一份结构化当前 Note，User 可以阅读、富文本编辑并安全保存。

**Blocked by:** 02: 配置转录与摘要供应商; 05: 使用 OpenAI 生成第一个 Transcript

**Status:** resolved

- [x] 自动纪要开启时，Transcript 成功后创建独立 summary Processing Stage；关闭时保留手动生成入口。
- [x] UI 展示等待生成、生成中、生成失败和已完成状态，summary 失败不影响 Transcript。
- [x] OpenAI adapter 从 Transcript 生成包含概述、主题与关键观点、决策和待办章节的候选结果。
- [x] 每个 Voice Session 最多一份当前 Note；编辑器结构化 JSON 是权威正文，Markdown 和纯文本为投影。
- [x] Note 记录生成所用 Transcript revision、provider 和 model。
- [x] User 可编辑标题、段落和列表，并看到保存中、已保存和冲突状态。
- [x] Note 更新使用乐观并发；版本冲突返回当前版本且不静默覆盖。
- [x] 详情页桌面双栏、窄屏标签页、键盘及辅助技术均可阅读和编辑 Note。
- [x] 完整应用测试覆盖自动生成、手动生成、失败后仅重试 summary 和并发编辑冲突。

## Answer

- `notes` table (one per session): structured blocks are authoritative;
  markdown/plaintext are derived projections written on every save;
  `generated_from_transcript_revision`, provider, model, and a `version`
  counter for optimistic concurrency are stored.
- Summary pipeline: `chat/completions` adapter (strict-JSON prompt with
  overview/key-points/decisions/action-items sections; fenced-JSON tolerant)
  normalized into a NoteDraft; executor dispatches by stage kind; the
  transcription success path chains `enqueueSummaryStage` when autoNote is on
  (silently skipped when no summary provider is configured); manual entry via
  `POST …/stages/summary/generate` (409 note_exists / no_transcript /
  stage_active with machine-readable reasons). Same claim/heartbeat/cancel/
  idempotency machinery as transcription.
- Note editing: `PATCH /api/sessions/:id/note` with `expectedVersion` —
  conflicts return 409 with the current version and never overwrite; manual
  title edits stamp `title_edited_at` (manual-title protection lands with
  ticket 12's preview flow).
- UI: note section on the detail page with provenance line
  (provider/model/generated-from-revision), line-based editor (# heading,
  - bullet) over the block model, explicit 保存中/已保存/冲突 states with a
  reload action on conflict.
- Tests: 3 summary adapter contract tests; 4 full-app suites (auto-note with
  revision provenance, manual generate + duplicate refusal, summary failure
  leaving the transcript intact with note_failed status, optimistic-concurrency
  edit with projections); Playwright spec now verifies the auto-generated note
  end-to-end and an edit that survives reload.
