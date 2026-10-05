# 05: 使用 OpenAI 生成第一个 Transcript

**What to build:** User 上传 Recording 后，系统通过持久化异步 Processing Stage 调用 OpenAI Transcription Provider，最终在 Voice Session 中展示带时间戳和 Speaker 的 Transcript。

**Blocked by:** 02: 配置转录与摘要供应商; 03: 上传并查看第一个 Recording

**Status:** ready-for-agent

- [ ] 完成上传后创建 transcription Processing Stage，并由 Worker 异步领取而不是在 HTTP 请求中执行。
- [ ] UI 展示已上传、等待转录、转录中、转录失败和转录完成状态，刷新后状态保持真实。
- [ ] OpenAI adapter 将供应商结果规范化为 Transcript、Speaker 和有序 Transcript Segment，不向领域层泄露原始响应。
- [ ] Transcript Segment 保存有效的开始/结束毫秒、Speaker 和文字；检测语言保存在 Transcript。
- [ ] 成功结果通过幂等完成语义只写入一次，队列重复投递不创建重复 Transcript 或 Segment。
- [ ] 失败保存稳定错误码和安全摘要，不把供应商响应正文、凭证或用户内容写入日志。
- [ ] Voice Session 详情可阅读 Transcript，并显示使用的 provider、model 和检测语言。
- [ ] provider 契约测试覆盖成功、认证失败、限流、超时、畸形时间戳和说话人规范化。
- [ ] 完整应用测试通过模拟 OpenAI 端点覆盖上传到 Transcript 的第一条纵向链路。
