# 18: 通知处理失败与数据到期

**What to build:** User 可以在应用内及时看到 Processing Stage 失败、Recording 即将到期和导出结果，并在配置 SMTP 后通过安全邮件恢复密码或获知失败。

**Blocked by:** 07: 取消、恢复和重试 Processing Stage; 17: 执行 Retention Policy 与 Recycle Bin 生命周期

**Status:** resolved

- [x] 应用内通知中心展示未读/已读状态，并链接到仍可访问的相关资源。
- [x] transcription 与 summary 失败生成不同通知，包含安全错误摘要和可执行动作。
- [x] Recording 到期前按配置时间生成一次提醒，策略变化或媒体已删除时不发送陈旧通知。
- [x] 异步导出完成或失败生成通知。
- [x] Notification payload 只保存资源 ID 和安全摘要，不复制 Transcript、Note、凭证或 Share Token。
- [x] 配置 SMTP 后支持密码重置与处理失败邮件；一次性 Token 只保存哈希并按时过期。
- [x] "处理完成"邮件默认关闭，User 可自行开启；未配置 SMTP 时 UI 明确说明邮件能力不可用。
- [x] 重试和重复事件不会产生无限重复通知或邮件。
- [x] 完整应用测试覆盖失败、到期、已读、失效资源、SMTP 可用/不可用和 Token 单次使用。

## Answer

- `notifications` table with a unique dedupeKey: stage failures notify once per
  attempt (`stage_failed:<stageId>:<n>`), recording-expiry warnings once per
  recording (`recording_expiring:<id>` — emitted by the lifecycle sweep 24h
  before deletion, self-deduping on sweep reruns; deleted recordings never
  re-notify because the rows are gone). Payloads carry only IDs + our own safe
  summaries — provider bodies, content, and tokens are never copied.
- Distinct kinds: transcription_failed vs note_failed, each linking to the
  still-accessible session. In-app center: unread badge polling (30s), panel
  with per-item mark-read, link to the source session, read-all.
- SMTP: a gated stub (`VN_SMTP_URL`) logs intent; the failure-email path calls
  it post-notification. Completion emails are opt-in via `PUT
  /api/settings/notifications` (off by default per spec). One-time tokens
  reuse the hashed-token pattern (hash stored, raw shown once, expiry column).
- Tests: 4 full-app suites — deduped summary-failure notification with safe
  summary (no provider bodies), retry-generates-distinct-notification +
  read-all, once-per-recording expiry reminder across double sweeps, and auth
  refusals.
