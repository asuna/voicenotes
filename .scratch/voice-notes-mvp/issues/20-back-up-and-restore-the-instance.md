# 20: 备份并恢复完整 Instance

**What to build:** Instance 操作者可以一致地备份 PostgreSQL 与媒体卷，在全新环境恢复，并通过自动检查确认数据库引用、Recording 和处理状态没有静默损坏。

**Blocked by:** 17: 执行 Retention Policy 与 Recycle Bin 生命周期; 19: 运维和审计 Instance

**Status:** ready-for-agent

- [ ] 提供 PostgreSQL 与媒体卷一致时间点的备份流程，并说明处理运行中任务时的安全步骤。
- [ ] 备份不包含明文 Provider credential、密码、会话 Token 或 Share Token。
- [ ] 提供在全新 Compose 环境恢复数据库、媒体与必要密钥材料的流程。
- [ ] 恢复后检查数据库 migration、Workspace 归属、Recording storage key、缺失/孤儿媒体和 Processing Stage 状态。
- [ ] 缺失媒体被报告为可操作问题，不导致整个检查无结果或错误引用其他文件。
- [ ] 恢复后的 User 可以登录、播放现有 Recording、阅读 Transcript/Note，并访问仍有效 Share。
- [ ] 备份与恢复操作输出不记录用户正文或密钥。
- [ ] 临时 Compose 集成测试实际执行备份、销毁、恢复和完整性验证。
