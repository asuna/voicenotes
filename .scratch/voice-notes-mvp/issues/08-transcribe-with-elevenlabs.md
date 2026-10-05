# 08: 使用 ElevenLabs 转录

**What to build:** User 可以选择 ElevenLabs 作为 Transcription Provider，并通过与 OpenAI 相同的上传、状态和 Transcript 体验完成转录。

**Blocked by:** 02: 配置转录与摘要供应商; 05: 使用 OpenAI 生成第一个 Transcript

**Status:** ready-for-agent

- [ ] Provider Configuration 可以保存并验证 ElevenLabs 转录所需 endpoint、model、凭证和受支持选项。
- [ ] 上传前与重试前明确显示 ElevenLabs 和选定 model。
- [ ] ElevenLabs adapter 将语言、Speaker、时间戳和 Segment 规范化为现有领域结果。
- [ ] 供应商特有字段不泄露到 Transcript interface、UI 或通用 Processing Stage。
- [ ] ElevenLabs 认证失败、限流、超时和畸形响应映射为稳定安全错误。
- [ ] ElevenLabs 失败时不自动回退 OpenAI；User 可修改配置后手动重试。
- [ ] 同一 Voice Session 的幂等与取消行为和 OpenAI 路径一致。
- [ ] provider 契约测试和完整应用测试使用受控 ElevenLabs 模拟端点验证端到端结果。
