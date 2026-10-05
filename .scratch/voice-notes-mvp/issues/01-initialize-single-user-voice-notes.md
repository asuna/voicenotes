# 01: 初始化单用户 Voice Notes

**What to build:** 交付第一个可运行的纵向切片：部署者启动应用，通过网页一次性初始化 Instance，创建唯一 User、Personal Workspace 和 Workspace Owner Membership，随后登录并进入可导航的个人首页。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Docker Compose 可启动 Web、API、Worker、PostgreSQL 和 Redis，并提供基础存活/就绪结果。
- [ ] 未初始化 Instance 只允许访问初始化、健康检查和必要静态资源。
- [ ] 初始化在一个事务中创建唯一 User、Personal Workspace、Owner Membership 和 System Administrator 身份。
- [ ] 初始化成功后再次初始化会稳定失败，且不会创建部分或重复数据。
- [ ] User 可用邮箱和密码登录、刷新会话、查看当前身份并安全退出。
- [ ] 密码使用 Argon2id；会话 Token 只保存哈希并通过安全 Cookie 传递。
- [ ] 登录后直接进入包含首页、语音会话、待办事项和设置入口的 Personal Workspace shell，不显示 Workspace 切换器。
- [ ] shell 建立中英文、浅色/深色、窄屏、键盘焦点和 reduced-motion 的共享基线。
- [ ] 完整应用测试通过用户可见 interface 覆盖初始化、重复初始化、登录和退出。
