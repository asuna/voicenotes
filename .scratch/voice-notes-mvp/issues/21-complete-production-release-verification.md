# 21: 完成生产发布验证

**What to build:** 交付可供个人用户自托管的 Voice Notes MVP：从 HTTPS 初始化、上传和处理，到修订、Share、删除、备份与恢复的完整闭环在安全、双语、响应式和无障碍基线上通过发布验证。

**Blocked by:** 08: 使用 ElevenLabs 转录; 10: 使用 OpenAI-compatible 服务生成 Note; 12: 通过 Note Preview 安全重新生成; 13: 提取并管理 Action Item; 16: 导出 Note 与 Transcript; 18: 通知处理失败与数据到期; 20: 备份并恢复完整 Instance

**Status:** ready-for-agent

- [ ] 可选 Caddy 配置为公开 URL 提供 HTTPS，应用只信任显式配置的反向代理头。
- [ ] Web、API、Worker、PostgreSQL 和 Redis 具有可靠 liveness/readiness，数据库 migration 只由单次任务执行。
- [ ] API、Worker 和 FFmpeg 以非 root 身份运行，并受 CPU、内存、媒体时长、输出大小和执行超时限制。
- [ ] 登录、初始化、Share 解锁、上传创建和处理重试具有差异化限流与稳定安全错误。
- [ ] 完整用户链覆盖初始化、登录、可恢复上传、OpenAI/ElevenLabs 转录、OpenAI/compatible Note、修订、Action Item、搜索、Share、导出、删除和恢复。
- [ ] 中英文、浅色/深色、桌面/窄屏、完整键盘、可见焦点、WCAG AA 和 reduced-motion 通过自动化或人工发布检查。
- [ ] 默认测试不访问真实供应商；受控 smoke test 可用真实凭证分别验证四种 provider adapter，凭证不进入报告。
- [ ] Compose 重启不会丢失权威状态或媒体；失败 Processing Stage 可恢复，过期清理可继续。
- [ ] 发布检查确认没有业务查询依赖唯一 User、固定 Workspace ID 或绕过 Workspace Access Module。
- [ ] 发布说明列出首版单用户、单节点、本地 MediaStore 及所有明确排除能力，不暗示尚未实现的团队、S3、本地识别或公开 API。
