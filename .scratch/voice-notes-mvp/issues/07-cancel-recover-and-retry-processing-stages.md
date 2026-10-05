# 07: 取消、恢复和重试 Processing Stage

**What to build:** User 和 System Administrator 可以理解、取消及重试失败或停滞的处理；Worker 崩溃和重复投递不会让 Voice Session 永久卡住或重复写入收费结果。

**Blocked by:** 05: 使用 OpenAI 生成第一个 Transcript

**Status:** ready-for-agent

- [ ] 每次执行创建 Processing Attempt，包含 attempt number、稳定幂等键、provider/model 非敏感快照、租约和心跳。
- [ ] Worker 崩溃或心跳超时后，未完成 attempt 可安全恢复或重新入队。
- [ ] User 可请求取消运行中的 Processing Stage，并看到“外部调用可能不能立即停止且费用可能已产生”的说明。
- [ ] Provider 支持取消时尝试转发；不支持时，取消后的迟到结果不能覆盖更新状态。
- [ ] 转录失败页面显示安全、可操作说明，并允许只重试 transcription stage。
- [ ] 重试前显示当前有效 provider 和 model；配置变更只影响新的 attempt。
- [ ] 不进行自动跨供应商回退。
- [ ] 并发完成、重复消息、迟到结果和取消竞争通过事务或 compare-and-set 保持单一成功结果。
- [ ] 完整应用及集成测试覆盖超时、限流、崩溃恢复、取消、重试和幂等性。
