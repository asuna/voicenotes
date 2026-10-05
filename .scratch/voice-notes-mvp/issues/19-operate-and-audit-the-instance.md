# 19: 运维和审计 Instance

**What to build:** System Administrator 可以在不浏览用户正文的情况下查看 Instance 健康、处理状态、磁盘和供应商用量，安全重试失败工作并审计敏感操作。

**Blocked by:** 02: 配置转录与摘要供应商; 07: 取消、恢复和重试 Processing Stage; 09: 使用 OpenAI 生成并编辑 Note; 17: 执行 Retention Policy 与 Recycle Bin 生命周期

**Status:** ready-for-agent

- [ ] 管理界面分别展示 PostgreSQL、Redis、Worker 和 MediaStore 的存活/就绪状态。
- [ ] System Administrator 可查看队列深度、运行中/失败 Processing Attempt，并从安全摘要进入受控重试。
- [ ] 用量按 Workspace、Voice Session、provider 和 capability 汇总音频秒数、Token 与估算成本，但首版不执行计费。
- [ ] 显示媒体与数据库相关容量指标，并在磁盘接近限制时给出可操作警告。
- [ ] Provider Configuration、Share、删除、恢复、保留策略和 Instance 设置变更产生不含正文的审计事件。
- [ ] 管理 interface 不提供搜索或读取 Transcript、Note、Recording 内容的常规入口。
- [ ] 结构化日志包含 request、Voice Session、Processing Stage 和 attempt 关联 ID，但擦除内容、密码、凭证和 Token。
- [ ] 产品遥测默认关闭；显式开启匿名指标也不发送文件名、邮箱、内容或稳定跨 Instance User 标识。
- [ ] 完整应用测试验证健康降级、用量、审计、受控重试、正文不可见和敏感日志擦除。
