# voicenotes

## 0.3.1

### Patch Changes

- 5e36be0: zh: 更新记录条目支持 `zh:` / `en:` 双语标注，侧栏面板按界面语言显示对应文案；未标注的条目在两种语言下都显示。
  en: Changelog entries can be tagged with `zh:` / `en:` markers; the sidebar panel shows the text matching the UI language, and untagged entries are shown in both.

## 0.3.0

### Minor Changes

- 1d3f4a1: 分享支持按需开放原始录音访问：创建分享时可勾选“允许访问原始录音”（默认关闭），分享页在转录稿页签顶部提供音频播放器（支持拖动进度），受同一链接 Token 与密码保护；未勾选时分享行为与之前完全一致。

## 0.2.1

### Patch Changes

- 20d2c6a: 公共分享页（转写分享链接）交互优化：摘要与转录稿改为页签原地切换（默认显示摘要，不再使用 `#` 锚点跳转）；摘要正文不再提前限宽换行，占满阅读容器宽度。
- 4f8afc9: 公共分享页（转写分享链接）阅读容器从 960px 放宽到 1280px，宽屏下减少两侧留白，版式保持单栏不变。
- 57d70b0: 首页"最近的语音会话"中的分享按钮改为就地弹出 shadcn Popover 显示分享设置（密码 / 有效期 / 创建链接 / 撤销），不再跳转到会话详情的"分享摘要与转录稿"页签；会话详情页签保持不变。

## 0.2.0

### Minor Changes

- c332235: Keep a version history for the transcript, note and mind map. Every write of
  one of those artifacts — transcription, generation, a manual edit, an accepted
  preview, or a restore — leaves an immutable snapshot behind (newest 20 per
  artifact), and each panel's **History** button lets you read an earlier version
  and restore it. Restoring is itself recorded as a new version, so it can be
  undone the same way.
  
  Migration: `artifact_versions` is a new table with no backfill — history starts
  at the first write after upgrading. Existing transcripts, notes and mind maps
  are untouched.

### Patch Changes

- 7df300f: Add an API reference at `/docs`, rendered by Scalar. The OpenAPI 3.1 document
  is generated from the API's own route table and served to signed-in users at
  `/api/openapi.json`, so it always matches what this instance can do; the API
  tests fail when a route ships without a description. No new configuration.

## 0.1.3

### Patch Changes

- c850457: Group the system administration page into shadcn tabs — users, audit log and
  system status — so the page no longer stacks every admin panel at once. The
  active tab lives in `?tab=` and only that tab's data is read and rendered.
- bdb354c: Replace the placeholder "VN" lettering with a real product mark — a waveform
  resolving into note lines — as the sidebar, sign-in and public-share badge and
  as the favicon. The master artwork is `apps/web/public/logo.svg`.

## 0.1.2

### Patch Changes

- The sidebar footer now shows the product version; clicking it opens the changelog,
  and every release entry names the commit that shipped it (the running build's hash
  is shown too). Regenerate the data with `pnpm release:info` — it runs automatically
  after `pnpm changeset:version`.

## 0.1.1

### Patch Changes

- Recordings stay playable when the media volume moves between releases: reads fall
  back to `VN_MEDIA_LEGACY_ROOTS`, a new `media:repair` command scans the database
  against the disk and re-links misplaced files, and the player reports a missing
  recording instead of a bare 404.
  
  Migration: for an environment affected by a moved volume, set
  `VN_MEDIA_LEGACY_ROOTS=/old/media` (comma separated) to restore playback
  immediately, then run
  `pnpm --filter @voicenotes/api media:repair --search /old/media --fix` to move the
  files back into `MEDIA_ROOT`.
- Fix playback and downloads of recordings that live in a Team Workspace. Requests
  that cannot carry a header — the audio stream, native export downloads — now
  resolve the workspace from the `vn_ws` cookie; previously they fell back to the
  Personal Workspace and answered "Recording not found." No configuration change
  is needed.
- UI refresh: native dropdowns became shadcn comboboxes, settings are grouped into
  tabs, the sessions sidebar uploads in the background with an in-place progress
  row, tags can be deleted from their chips, speaker renaming moved onto the speaker
  filters (double-click, with a tooltip), transcript search is collapsed by default,
  the mind map gained full-page and fullscreen modes, and phone layouts no longer
  scroll sideways.
