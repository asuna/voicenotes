# 18: 通知处理失败与数据到期

**What to build:** User 可以在应用内及时看到 Processing Stage 失败、Recording 即将到期和导出结果，并在配置 SMTP 后通过安全邮件恢复密码或获知失败。

**Blocked by:** 07: 取消、恢复和重试 Processing Stage; 17: 执行 Retention Policy 与 Recycle Bin 生命周期

**Status:** ready-for-agent

- [ ] 应用内通知中心展示未读/已读状态，并链接到仍可访问的相关资源。
- [ ] transcription 与 summary 失败生成不同通知，包含安全错误摘要和可执行动作。
- [ ] Recording 到期前按配置时间生成一次提醒，策略变化或媒体已删除时不发送陈旧通知。
- [ ] 异步导出完成或失败生成通知。
- [ ] Notification payload 只保存资源 ID 和安全摘要，不复制 Transcript、Note、凭证或 Share Token。
- [ ] 配置 SMTP 后支持密码重置与处理失败邮件；一次性 Token 只保存哈希并按时过期。
- [ ] “处理完成”邮件默认关闭，User 可自行开启；未配置 SMTP 时 UI 明确说明邮件能力不可用。
- [ ] 重试和重复事件不会产生无限重复通知或邮件。
- [ ] 完整应用测试覆盖失败、到期、已读、失效资源、SMTP 可用/不可用和 Token 单次使用。
