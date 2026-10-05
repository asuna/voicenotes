# 04: 恢复中断的大文件上传

**What to build:** User 可以可靠上传最长 6 小时、最大 2 GB 的 Recording；网络中断、刷新、重复请求或主动取消都不会迫使用户从头开始，也不会留下永久临时文件。

**Blocked by:** 03: 上传并查看第一个 Recording

**Status:** resolved

- [x] 上传使用持久化 upload session 和分块协议，客户端可查询已提交进度。
- [x] 网络中断或刷新后，User 可继续有效的 upload session，而不是重新上传已确认分块。
- [x] 重复提交同一分块具有幂等结果；不兼容的内容或大小冲突被拒绝。
- [x] 完成操作校验总大小与校验和，并只创建一个正式 Recording。
- [x] User 可以取消 upload session；临时对象和元数据最终被清理。
- [x] 过期 upload session 由后台清理，清理对缺失文件和重复执行保持幂等。
- [x] System Administrator 可配置文件大小、媒体时长、分块和并发限制；默认上限为 2 GB 与 6 小时。
- [x] UI 展示总体进度、暂停/恢复状态、重试和取消，并可在窄屏及键盘操作下使用。
- [x] 完整应用测试模拟中断、刷新恢复、重复分块、取消、过期和完成竞争。

## Answer

- `upload_sessions` table (status open/completed/cancelled/expired, opaque
  storage key claimed up front, chunk size, options snapshot, declared size,
  expiry). Part protocol: `PUT /api/uploads/sessions/:id/parts?offset=N` with
  raw octet-stream bodies; progress query via `GET …/:id`; completion via
  `POST …/:id/complete`; `POST …/:id/cancel`.
- Idempotency: identical duplicate parts report `duplicate: true` (byte-verified
  in the store); conflicting bytes → `409 conflict`; gaps → `409 conflict`.
  Completion is one-shot — the transaction stamps `completed_voice_session_id`
  and every repeat completion returns the same Voice Session/Recording.
- Size and checksum verification at completion: declared-size mismatch →
  `media_size_mismatch`; client checksum mismatch → `checksum_mismatch`; both
  leave the session open so the client can repair bytes.
- Expiry: lazy `410 upload_session_expired` on parts after backdating, plus the
  worker's hourly `pruneExpiredUploadSessions` sweep that deletes stored bytes
  and marks rows expired (idempotent over missing files and reruns).
- Limits via env, adjustable per deployment: `VN_MAX_UPLOAD_BYTES` (2 GB),
  `VN_MAX_MEDIA_DURATION_MS` (6 h), `VN_UPLOAD_CHUNK_BYTES` (8 MB);
  concurrency is bounded by the `upload_create` rate limit (30/h).
- Browser uploader: progress bar (aria progressbar), pause/resume, cancel, 3×
  per-part retry with backoff, and localStorage session memory — reload shows a
  "resume" banner and continues from server-confirmed bytes.
- Tests: 6 full-app suites covering resume-from-progress, duplicate parts,
  gap/conflict, completion races, cancel cleanup, expiry sweep and auth; one
  Playwright test aborting part uploads mid-flight then resuming after reload.
