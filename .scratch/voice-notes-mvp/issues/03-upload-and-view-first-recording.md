# 03: 上传并查看第一个 Recording

**What to build:** User 可以选择一个受支持的音频或视频，设置语言和说话人选项，安全上传到 LocalMediaStore，并在列表与详情中看到新建 Voice Session 和 Recording 元数据。

**Blocked by:** 01: 初始化单用户 Voice Notes

**Status:** resolved

- [x] 上传表单接受 MP3、M4A、WAV、OGG、FLAC、MP4、MOV 和 WebM，并显示文件名、类型和大小。
- [x] User 可选择自动/指定转录语言、说话人分离、预计说话人数、Note 语言和自动生成 Note。
- [x] 服务端通过 magic bytes 与 FFmpeg 探测校验媒体，不信任扩展名或客户端 MIME。
- [x] 不支持、损坏、超大或超长媒体返回稳定错误且不创建 Voice Session 或正式 Recording。
- [x] 有效上传通过不透明 storage key 写入 LocalMediaStore；数据库不保存宿主机绝对路径。
- [x] 上传完成原子创建 workspace-scoped Voice Session 与唯一 Recording；重复完成请求返回同一结果。
- [x] 语音会话列表显示标题、创建时间、时长和上传后状态，详情显示 Recording 元数据及处理设置。
- [x] 默认标题来自原文件名，所有资源查询同时匹配资源 ID 与 `workspace_id`。
- [x] 完整应用测试覆盖有效音频、有效视频、损坏媒体和跨 Workspace 访问拒绝。

## Answer

- `MediaStore` seam in `@voicenotes/domain` + `LocalMediaStore` adapter
  (opaque base64url keys, nested sharded paths, exact-offset append with
  duplicate detection, range reads, idempotent delete, path-traversal refusal).
  Contract tests cover all of it (`media-store.test.ts`).
- Upload pipeline (`POST /api/uploads`, multipart, streamed): sha256 + size
  while streaming into the store, magic-byte container sniffing (ftyp brand
  disambiguation for mp4/m4a/mov), real `ffprobe` validation (container allow
  list, audio track presence, duration cap), then one transaction creating the
  workspace-scoped Voice Session and its single Recording. Failures delete the
  stored object and return stable codes: `media_unsupported`, `media_corrupt`,
  `media_too_large` (stream truncation + explicit byte check),
  `media_too_long`; no session is created on any failure.
- Uploads are refused with `409 provider_not_configured` while no effective
  transcription provider exists; the home form shows the provider/model that
  will be used and blocks submission when unconfigured.
- Sessions list/detail endpoints match resource ID and `workspace_id` together
  (proven by a foreign-workspace isolation test inserting rows directly);
  storage keys never leave the API. Default title derives from the filename.
- UI: home upload form (8 formats, file meta, transcript language, speaker
  mode + expected speakers, note language, auto-note), sessions list with
  status chips, session detail with recording metadata and processing settings.
- Tests: 7 LocalMediaStore contract tests, 7 full-app upload tests (fixtures
  generated with real ffmpeg: wav/mp4, bogus bytes, corrupt container, limits,
  isolation, unauthenticated), 1 Playwright end-to-end upload through the
  browser with a committed fixture.
