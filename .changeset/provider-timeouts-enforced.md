---
'voicenotes': patch
---

zh: 供应商调用的超时现在真的会生效：摘要/转写此前用 `cancel signal ?? 超时 signal`，流水线传了取消信号，10 分钟上限就被整个绕过；现在取消与预算合并成一个 `AbortSignal`，超时也能覆盖读取响应体（慢速吐 body 会按超时处理，不再误报「响应无法解析」）。问答流式回答改成「总预算 + 空闲超时」双阈值：只有真正的内容增量会重置空闲计时，供应商只发 keep-alive 时会被中断。所有预算都可用环境变量调整：`VN_SUMMARY_TIMEOUT_MS`、`VN_TRANSCRIPTION_TIMEOUT_MS`、`VN_ASK_TIMEOUT_MS`、`VN_ASK_IDLE_TIMEOUT_MS`、`VN_EMBEDDING_TIMEOUT_MS`。
en: Provider timeouts now actually apply. Summary and transcription calls combined the caller's cancel signal and the budget with `signal ?? timeout`, so a stage cancel signal silently disabled the ten-minute cap; cancel and budget are now one combined `AbortSignal`, and the budget covers reading the response body too (a slow body is a timeout instead of a "malformed response"). Streamed answers use two budgets — a hard cap plus an idle guard that only real deltas reset, so keep-alive comments cannot hold a stalled answer open. Every budget is configurable: `VN_SUMMARY_TIMEOUT_MS`, `VN_TRANSCRIPTION_TIMEOUT_MS`, `VN_ASK_TIMEOUT_MS`, `VN_ASK_IDLE_TIMEOUT_MS`, `VN_EMBEDDING_TIMEOUT_MS`.
