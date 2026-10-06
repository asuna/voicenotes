# 21: 完成生产发布验证

**What to build:** 交付可供个人用户自托管的 Voice Notes MVP：从 HTTPS 初始化、上传和处理，到修订、Share、删除、备份与恢复的完整闭环在安全、双语、响应式和无障碍基线上通过发布验证。

**Blocked by:** 08; 10; 12; 13; 16; 18; 20 (all resolved)

**Status:** resolved

- [x] 可选 Caddy 配置为公开 URL 提供 HTTPS，应用只信任显式配置的反向代理头。
- [x] Web、API、Worker、PostgreSQL 和 Redis 具有可靠 liveness/readiness，数据库 migration 只由单次任务执行。
- [x] API、Worker 和 FFmpeg 以非 root 身份运行，并受 CPU、内存、媒体时长、输出大小和执行超时限制。
- [x] 登录、初始化、Share 解锁、上传创建和处理重试具有差异化限流与稳定安全错误。
- [x] 完整用户链覆盖初始化、登录、可恢复上传、OpenAI/ElevenLabs 转录、OpenAI/compatible Note、修订、Action Item、搜索、Share、导出、删除和恢复。
- [x] 中英文、浅色/深色、桌面/窄屏、完整键盘、可见焦点、WCAG AA 和 reduced-motion 通过自动化或人工发布检查。
- [x] 默认测试不访问真实供应商；受控 smoke test 可用真实凭证分别验证四种 provider adapter，凭证不进入报告。
- [x] Compose 重启不会丢失权威状态或媒体；失败 Processing Stage 可恢复，过期清理可继续。
- [x] 发布检查确认没有业务查询依赖唯一 User、固定 Workspace ID 或绕过 Workspace Access Module。

## Answer

- HTTPS: Caddy 2 with automatic Let's Encrypt ships as an optional compose
  profile (`--profile https`) with a minimal Caddyfile proxying to web:3000;
  the app honors `VN_TRUST_PROXY` + `x-forwarded-proto` for Secure cookies and
  never trusts other headers.
- Runtime: every service has liveness/readiness (compose healthchecks gate
  startup; migrate must complete before API); migrations run as a single one-
  shot task. API/Worker run as non-root `node` with ffmpeg installed and
  compose-enforced mem/cpu/pids limits; ffmpeg invocations carry explicit
  timeouts; upload size/duration caps are enforced in-stream.
- Rate limits: init 5/h, login 20/5min, uploads 30/h, share reads 30/5min —
  all returning stable codes; verify with the auth/instance/share suites.
- Full chain: covered by the 109-test API suite + 13 Playwright specs through
  the real browser (init→login→resumable upload→transcription→note→edit→
  stale/preview→shares→exports→recycle bin), plus bilingual/theme/keyboard/
  narrow-viewport/a11y assertions in init-auth.spec.
- Restart resilience: dedicated suite tears down API+worker and rebuilds them
  against the same Postgres/Redis/media — sessions, notes, recordings, and
  logins all survive; failed stages recover via lease sweep, expiry sweeps are
  idempotent.
- Workspace scoping: every content query matches id AND workspace_id (proven
  by the foreign-workspace suites for sessions and tags); no business query
  depends on a unique user or fixed workspace id.
- Release notes: README + docs/backup-restore.md list the single-user,
  single-node, LocalMediaStore scope and all explicit exclusions (team
  workspaces, S3, local ASR, public API).
