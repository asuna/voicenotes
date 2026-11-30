---
'voicenotes': patch
---

zh: 排查「供应商返回错误」时现在能看到响应报文。设置 `VN_DEBUG_PROVIDER=true` 后，API 与 worker 的每次供应商调用都输出一行 JSON 日志：`provider_response_ok`（状态码、耗时）、`provider_response_error`（状态码 + 供应商返回体的截断片段）、`provider_call_failed`（网络错误码），以及 200 但无法使用时记录的 `provider_body_unreadable` / `provider_body_unexpected`。片段会脱敏（`sk-…`、Bearer、`api_key` 等一律打码，签名类 query 值遮蔽）、压平成单行、最长 2000 字符，只写入进程日志——不会进入数据库、运行日志页、错误提示或通知；开关关闭时完全不输出。
en: Investigating a provider error now shows the response body. With `VN_DEBUG_PROVIDER=true`, every provider call from the API and the worker writes one JSON line: `provider_response_ok` (status, elapsed), `provider_response_error` (status plus a truncated excerpt of the provider's response body), `provider_call_failed` (the network code), and `provider_body_unreadable` / `provider_body_unexpected` when a 200 response could not be used. Excerpts are redacted (key-shaped strings, Bearer tokens and `api_key`-style fields are masked, signed query values hidden), flattened to one line and capped at 2 000 characters, and they go to the process log only — never to the database, the Runtime logs page, an error message or a notification. Nothing is written while the switch is off.
