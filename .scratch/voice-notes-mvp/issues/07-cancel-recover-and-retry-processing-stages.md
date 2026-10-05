# 07: 取消、恢复和重试 Processing Stage

**What to build:** User 和 System Administrator 可以理解、取消及重试失败或停滞的处理；Worker 崩溃和重复投递不会让 Voice Session 永久卡住或重复写入收费结果。

**Blocked by:** 05: 使用 OpenAI 生成第一个 Transcript

**Status:** resolved

- [x] 每次执行创建 Processing Attempt，包含 attempt number、稳定幂等键、provider/model 非敏感快照、租约和心跳。
- [x] Worker 崩溃或心跳超时后，未完成 attempt 可安全恢复或重新入队。
- [x] User 可请求取消运行中的 Processing Stage，并看到"外部调用可能不能立即停止且费用可能已产生"的说明。
- [x] Provider 支持取消时尝试转发；不支持时，取消后的迟到结果不能覆盖更新状态。
- [x] 转录失败页面显示安全、可操作说明，并允许只重试 transcription stage。
- [x] 重试前显示当前有效 provider 和 model；配置变更只影响新的 attempt。
- [x] 不进行自动跨供应商回退。
- [x] 并发完成、重复消息、迟到结果和取消竞争通过事务或 compare-and-set 保持单一成功结果。
- [x] 完整应用及集成测试覆盖超时、限流、崩溃恢复、取消、重试和幂等性。

## Answer

- Attempts now claim atomically: the CAS claim increments `attempts_count` and
  returns the authoritative attempt number; the attempt row is inserted with
  `onConflictDoNothing` so duplicate queue hints revert the stage and no-op.
- Heartbeat runs every 2s during execution, extending the 5-minute lease; a
  cancel request aborts the in-flight provider call via the adapter's
  AbortSignal at the next heartbeat tick.
- Cancellation: pending stages cancel immediately; running stages get
  `cancel_requested_at` and the UI shows the cost caveat ("第三方调用可能无法
  立即停止，且费用可能已经产生"). The success write serializes against
  cancellation with `SELECT … FOR UPDATE`: when a cancel wins the race the
  provider result is discarded (attempt superseded, stage cancelled) and no
  transcript is ever written.
- Recovery: `recoverStalledAttempts` (worker interval, 30s) fails attempts with
  expired leases, returns stages to pending (bumping attempts_count past the
  stalled number), and re-enqueues; late results from the "dead" attempt
  cannot overwrite the retry thanks to the same CAS guards.
- Retry: `POST /api/sessions/:id/stages/transcription/retry` accepts only
  failed stages, snapshots the CURRENT effective provider/model (config edits
  apply to the new attempt), and never auto-switches providers. The failure UI
  shows the safe error code+summary plus the provider that will be used.
- Tests: 5 full-app suites — retry-until-healthy (rate-limited → fixed config
  → success, attempt history ≥3, succeeded-retry conflicts), pending-cancel,
  mid-flight cancel with the 8s slow endpoint (late result discarded, no
  transcript), simulated crash recovery with lease expiry, and ownership
  denials; plus the duplicate-delivery and malformed/timeout suites from 05.
