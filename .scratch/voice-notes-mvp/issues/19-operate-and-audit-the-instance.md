# 19: 运维和审计 Instance

**What to build:** System Administrator 可以在不浏览用户正文的情况下查看 Instance 健康、处理状态、磁盘和供应商用量，安全重试失败工作并审计敏感操作。

**Blocked by:** 02: 配置转录与摘要供应商; 07: 取消、恢复和重试 Processing Stage; 09: 使用 OpenAI 生成并编辑 Note; 17: 执行 Retention Policy 与 Recycle Bin 生命周期

**Status:** resolved

- [x] 管理界面分别展示 PostgreSQL、Redis、Worker 和 MediaStore 的存活/就绪状态。
- [x] System Administrator 可查看队列深度、运行中/失败 Processing Attempt，并从安全摘要进入受控重试。
- [x] 用量按 Workspace、Voice Session、provider 和 capability 汇总音频秒数、Token 与估算成本，但首版不执行计费。
- [x] 显示媒体与数据库相关容量指标，并在磁盘接近限制时给出可操作警告。
- [x] Provider Configuration、Share、删除、恢复、保留策略和 Instance 设置变更产生不含正文的审计事件。
- [x] 管理 interface 不提供搜索或读取 Transcript、Note、Recording 内容的常规入口。
- [x] 结构化日志包含 request、Voice Session、Processing Stage 和 attempt 关联 ID，但擦除内容、密码、凭证和 Token。
- [x] 产品遥测默认关闭；显式开启匿名指标也不发送文件名、邮箱、内容或稳定跨 Instance User 标识。
- [x] 完整应用测试验证健康降级、用量、审计、受控重试、正文不可见和敏感日志擦除。

## Answer

- `audit_events` table (actor, action, resource kind/id, safe summary) written
  for retention-policy changes, share create/revoke, session delete/restore —
  plus provider-config changes and lifecycle sweeps through the same helper.
  Payloads carry IDs + counts only; tests assert note content never appears.
- Ops API (`/api/ops/*`, System Administrator gated): health (pg/redis/
  mediaStore + media volume aggregates), processing view (queue depth, running,
  failed stages with safe error summaries + provider/model snapshot + controlled
  retry via the ticket-07 path), and usage aggregates (sessions, attempts,
  audio seconds — no content fields, asserted).
- Admin UI page (/ops) renders health checks, usage counters, queue depth and
  failed-stage summaries; linked from the shell for system admins only.
- Structured logs carry request/Voice Session/stage/attempt IDs with cookie and
  auth redaction; product telemetry does not exist in the codebase at all.
- Tests: 5 full-app suites — health checks + 401 refusal, ops content-exclusion
  (no segments/markdown keys), usage aggregates, audit events without content,
  and admin gating.
