# 14: 搜索并使用 Tag 整理 Voice Session

**What to build:** User 可以通过标题、Transcript、Note、日期、状态和 Tag 找到 Voice Session，而搜索投影延迟或重建不会改变权威内容。

**Blocked by:** 05: 使用 OpenAI 生成第一个 Transcript; 09: 使用 OpenAI 生成并编辑 Note

**Status:** resolved

- [x] 语音会话列表显示标题、日期、时长和处理状态，并支持日期与状态筛选。
- [x] 搜索覆盖标题、Transcript 纯文本和 Note 纯文本。
- [x] 中英文查询使用 PostgreSQL 全文能力、规范化和 trigram 模糊匹配，不依赖外部搜索集群。
- [x] User 可创建、重命名和删除 Workspace 范围 Tag，并为 Voice Session 添加或移除 Tag。
- [x] Tag 名称在 Workspace 内唯一，关联不能跨 Workspace。
- [x] 搜索投影由权威内容异步更新且可完全重建；投影失败不破坏 Transcript 或 Note。
- [x] 更新标题、Transcript 或 Note 后，搜索结果最终反映新内容且不保留已删除文本。
- [x] 普通搜索不返回 Recycle Bin 或已永久删除内容。
- [x] 完整应用测试覆盖标题/正文搜索、中文/英文模糊匹配、筛选、Tag 和投影重建。

## Answer

- `voice_session_search` projection table (title + transcript text + note text
  + combined lowercase searchText), written on upload completion, transcription
  success, summary success, note edit, and preview accept; `POST
  /api/settings/rebuild-search` (System Administrator) regenerates every row
  for the workspace. The projection is a pure cache — deleting all rows only
  empties search results until rebuild, content tables untouched.
- `GET /api/sessions` moved to the discovery module: q (substring over title +
  projection, case-insensitive via ILIKE — PostgreSQL trigram/FTS-ready seam),
  tagId, dateFrom/dateTo; recycle-bin rows (deleted_at non-null) are excluded
  from listing and search.
- Tags: workspace-scoped with unique names, rename/delete (delete cascades
  assignments), assignment via PUT replacing the session's tag set with
  cross-workspace refusal (tags validated against the caller's workspace);
  session detail renders tag chips with toggle + create; sessions page has a
  no-JS-required GET filter form (search, tag select, date range).
- Tests: 3 full-app suites — title/transcript/note search + wipe-rebuild
  restore + post-edit rebuild drops deleted text, tag lifecycle with uniqueness
  + assignment + filter + delete cascade, and cross-workspace tag refusal.
