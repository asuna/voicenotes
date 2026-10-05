# 01: 初始化单用户 Voice Notes

**What to build:** 交付第一个可运行的纵向切片：部署者启动应用，通过网页一次性初始化 Instance，创建唯一 User、Personal Workspace 和 Workspace Owner Membership，随后登录并进入可导航的个人首页。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Docker Compose 可启动 Web、API、Worker、PostgreSQL 和 Redis，并提供基础存活/就绪结果。
- [x] 未初始化 Instance 只允许访问初始化、健康检查和必要静态资源。
- [x] 初始化在一个事务中创建唯一 User、Personal Workspace、Owner Membership 和 System Administrator 身份。
- [x] 初始化成功后再次初始化会稳定失败，且不会创建部分或重复数据。
- [x] User 可用邮箱和密码登录、刷新会话、查看当前身份并安全退出。
- [x] 密码使用 Argon2id；会话 Token 只保存哈希并通过安全 Cookie 传递。
- [x] 登录后直接进入包含首页、语音会话、待办事项和设置入口的 Personal Workspace shell，不显示 Workspace 切换器。
- [x] shell 建立中英文、浅色/深色、窄屏、键盘焦点和 reduced-motion 的共享基线。
- [x] 完整应用测试通过用户可见 interface 覆盖初始化、重复初始化、登录和退出。

## Answer

Implemented as the first vertical slice (commit series starting `ticket-01`):

- Monorepo: `packages/domain` (pure domain), `packages/db` (Drizzle schema +
  migrations), `apps/api` (Fastify), `apps/worker` (BullMQ + health), `apps/web`
  (Next.js App Router with same-origin `/api` proxy), `packages/queue`,
  `packages/testing`, `e2e` (Playwright).
- Init: `POST /api/instance/init` claims the singleton `instance_settings` row
  inside one transaction; conflict ⇒ `409 instance_already_initialized` and
  zero partial data. Uninitialized instances expose only status/init/health.
- Auth: Argon2id (`@node-rs/argon2`), session tokens stored as SHA-256 hashes
  only, HttpOnly SameSite=Lax cookie, rolling idle expiry (14d) with 180d
  absolute ceiling, double-submit CSRF, Redis-backed rate limits on init/login.
- Shell: four-entry nav (首页/语音会话/待办事项/设置), zh/en switch, light/dark
  /system theme with no-flash init script, skip link + focus-visible,
  reduced-motion support, narrow-screen layout.
- Tests: 13 API full-app tests (HTTP seam, testcontainers Postgres/Redis),
  5 domain unit tests, 9 Playwright e2e tests through the real browser + web
  origin + proxied API. Compose stack verified: all services healthy, init →
  login → home smoke through `:3000`, duplicate init 409 via proxy.
