---
'voicenotes': patch
---

zh: 管理页新增「运行日志」：实例管理员可以用 shadcn DataTable 查接口请求日志（级别、方法、路径、状态码、耗时、request id、用户、工作空间、错误码）和处理/供应商失败日志，支持级别、时间范围、关键词、方法、路径前缀、状态码区间、错误码、用户/工作空间筛选，全部在 SQL 侧分页排序。日志只存路径与稳定错误码，不含 query string、请求体或内容；写入是尽力而为，默认保留 7 天（`VN_REQUEST_LOG_ENABLED`、`VN_REQUEST_LOG_RETENTION_DAYS`）。
en: The ops page gains a Runtime logs tab: a System Administrator can query API request rows (level, method, path, status, latency, request id, actor, workspace, stable error code) and the durable provider/stage failures through shadcn data tables, filtering by level, time range, keyword, method, path prefix, status bucket, error code and workspace — paging and sorting run in SQL. Rows keep paths and stable error codes only (no query strings, bodies or content), writes are best-effort, and they are pruned after 7 days (`VN_REQUEST_LOG_ENABLED`, `VN_REQUEST_LOG_RETENTION_DAYS`).
