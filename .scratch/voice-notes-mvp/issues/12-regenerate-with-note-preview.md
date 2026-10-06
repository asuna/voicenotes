# 12: 通过 Note Preview 安全重新生成

**What to build:** User 可以基于当前 Transcript 重新生成 Note Preview，比较后接受或拒绝；现有人工 Note 和标题不会被模型静默覆盖。

**Blocked by:** 11: 修订 Transcript 并识别过期 Note

**Status:** resolved

- [x] 重新生成创建独立 Note Preview，并记录来源 Transcript revision、provider、model 和候选正文。
- [x] 每个 Voice Session 最多一个未处理 Preview；重复请求不会创建互相竞争的候选。
- [x] UI 清楚区分当前 Note 与 Preview，并展示主要变化及接受/拒绝动作。
- [x] 拒绝 Preview 只关闭候选，当前 Note 和 Action Item 保持不变。
- [x] 接受 Preview 在单个事务中替换当前 Note 投影并关闭候选。
- [x] Preview 生成期间 Transcript 再次变化时，接受操作要求明确确认或拒绝过期候选。
- [x] 模型可以保存 suggested title，但在 `title_edited_at` 存在时绝不覆盖 User 标题。
- [x] 已处理和过期 Preview 由后台安全清理。
- [x] 完整应用测试覆盖生成、重复请求、拒绝、接受、过期竞争和人工标题保护。

## Answer

- `note_previews` table (status generating/ready/accepted/rejected/expired,
  candidate title/blocks/markdown, source transcript revision, provider/model,
  suggested session title, stage reference). Regeneration is async: the
  endpoint creates the preview row + a preview-purpose summary stage (unique
  per session+stage+purpose), reusing an existing preview stage; the executor
  reads the stage's purpose and writes the candidate into the 'generating'
  preview row only — the current note is never touched during generation.
- One unprocessed preview: 'generating' rows block new requests (409
  preview_active); accept/reject close the candidate. Accept runs in one
  transaction (preview row locked FOR UPDATE): stale candidates
  (source revision < current) require `confirmStale: true` — without it the
  accept 409s with stale_preview + both revisions, and the current note is
  untouched. Acceptance replaces the note projection atomically, bumps the
  version, and stamps the model's suggested session title ONLY when
  `title_edited_at` is null.
- Cleanup: worker housekeeping (`pruneNotePreviews`) deletes processed previews
  older than 24h and expires abandoned 'generating' rows whose stage is no
  longer active. The executor's preview write targets only status='generating'
  rows so reused stages cannot resurrect closed candidates.
- Tests: 4 full-app suites — single-candidate lifecycle with reject-keeps-note
  and accept-replaces (version bump), manual-title protection, stale race with
  refusal + explicit confirmation, and generate-time isolation (note rows stay
  unique). Typecheck and full suites pass; e2e unaffected.
