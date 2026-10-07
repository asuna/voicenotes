# 17: 执行 Retention Policy 与 Recycle Bin 生命周期

**What to build:** User 可以单独永久删除 Recording，或将完整 Voice Session 放入 30 天 Recycle Bin 后恢复或永久清除；Retention Policy 自动控制媒体保留且所有访问面同步收敛。

**Blocked by:** 04: 恢复中断的大文件上传; 13: 提取并管理 Action Item; 14: 搜索并使用 Tag 整理 Voice Session; 15: 创建受控 Share

**Status:** resolved

- [x] Recording 默认永久保留，User 可选择 7、30、90 或 180 天 Retention Policy。
- [x] 到期清理只删除 Recording 与媒体衍生物，保留 Transcript、Note 和 Action Item。
- [x] User 可手动永久删除 Recording，并在确认前看到无法播放或重新转录的影响。
- [x] 删除 Voice Session 设置 `deleted_at` 与 30 天后的 `purge_after`，并立即使全部 Share 不可访问。
- [x] Recycle Bin 内容不出现在普通列表或搜索中；User 可查看、恢复或提前永久删除。
- [x] 恢复 Voice Session 不自动恢复已经撤销的 Share。
- [x] 永久清除删除关联内容、搜索投影和 MediaStore 对象，并对文件已缺失、重复执行和部分失败保持幂等。
- [x] 清理流程可观察且不会因单个失败对象阻塞其他到期资源。
- [x] 完整应用测试覆盖策略到期、单独媒体删除、Share 失效、搜索排除、恢复和永久清除。

## Answer

- Retention: `PUT /api/workspace/retention` with strict day validation
  (0/7/30/90/180; 0 = 永久 default) stamps recordings.retentionExpiresAt; the
  worker sweep deletes ONLY expired recordings (+`-audio` derivatives) from the
  MediaStore and the recordings table — transcripts, notes, and action items
  remain.
- Delete lifecycle: `POST …/delete` sets deleted_at + purge_after (+30d) and
  revokes every share in the same operation; binned sessions disappear from
  the listing, search, shares, and exports (all guards check deleted_at).
  `POST …/restore` clears the bin state; revoked shares deliberately stay
  revoked. `GET /api/recycle-bin` lists deleted sessions with purge dates.
- Permanent purge (`POST …/purge` + worker sweep for past purge_after):
  deletes media first (idempotent store.delete tolerates missing files), then
  all workspace-scoped rows (items, note, shares, search projection, session +
  cascading recordings/stages) in one transaction; repeating a purge is a
  no-op success. Recording-only delete keeps derived text.
- Worker: `runLifecycleSweep` hourly (retention + purge sweeps, per-object
  failure isolation); observable via structured logs.
- Tests: 5 full-app suites — bin/restore/share-kill/search-exclusion, purge
  idempotence (media + DB gone), retention sweep media-only deletion, purge
  sweep, recording-only delete, and retention day validation.

## Addendum (deployment fix)

Compose: the worker service was missing the `mediadata:/data/media` volume —
the API wrote recordings into the shared volume but the worker saw an empty
filesystem, so every transcription attempt failed with ENOENT (surfaced as
internal_error). Fixed by mounting the same named volume on worker (and
explicit `MEDIA_ROOT`); redeployed and verified the recording file resolves
inside the worker container.
