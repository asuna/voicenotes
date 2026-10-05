# 10: 使用 OpenAI-compatible 服务生成 Note

**What to build:** User 可以把兼容 Chat endpoint 设为 Summary Provider，并通过现有 Note 生成流程使用自托管或第三方兼容模型。

**Blocked by:** 02: 配置转录与摘要供应商; 09: 使用 OpenAI 生成并编辑 Note

**Status:** ready-for-agent

- [ ] Provider Configuration 支持独立 base URL、model、凭证和经过校验的非敏感选项。
- [ ] 配置验证区分无法连接、认证失败、不支持模型和响应格式错误。
- [ ] OpenAI-compatible adapter 产出与 OpenAI adapter 相同的 Note 领域结果和元数据。
- [ ] endpoint、model 和 provider 在生成前及重试前对 User 可见。
- [ ] 凭证与自定义 endpoint 不出现在日志、错误、审计 payload 或客户端回读中。
- [ ] compatible provider 失败时不自动回退 OpenAI。
- [ ] Note 编辑、并发、Processing Stage 和重试行为不因 provider 改变。
- [ ] 契约测试覆盖兼容成功响应、流式/非流式差异、超时、限流和畸形结构；完整应用测试覆盖一条端到端生成路径。
