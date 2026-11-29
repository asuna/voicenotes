---
'voicenotes': patch
---

zh: 修「供应商验证通过但调用失败」难以定位的问题。摘要配置的验证以前只 GET `/models`，只能证明密钥能读模型列表——地址、模型或 chat 路由不通时验证照样通过，生成时才以 `provider_unreachable` 失败。现在摘要验证会真实调用一次 `/chat/completions`（最多 1 token，20 秒预算），同时验证地址、模型、密钥和 chat 路径；转录/嵌入仍校验模型列表。另外 `provider_unreachable` 不再吞掉底层原因：失败摘要会附带网络错误码（如 `ECONNRESET`、`ENOTFOUND`、`UND_ERR_SOCKET`），会话错误提示与「失败日志」里都能看到。
en: Validation for the summary provider now exercises the path it will actually use. A model-list probe only proved the key could read `/models`, so a broken chat route, an unknown model or a key without chat permission passed validation and then failed generation with `provider_unreachable`. Summary validation sends one real completion (1 token, 20 s budget) against `/chat/completions`; transcription and embeddings keep the model-list probe. The failure itself is no longer opaque either: `provider_unreachable` now carries the underlying network code (`ECONNRESET`, `ENOTFOUND`, `UND_ERR_SOCKET`, ...) into the attempt summary, the session error and the ops failure log.
