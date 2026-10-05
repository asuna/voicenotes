# 12: 通过 Note Preview 安全重新生成

**What to build:** User 可以基于当前 Transcript 重新生成 Note Preview，比较后接受或拒绝；现有人工 Note 和标题不会被模型静默覆盖。

**Blocked by:** 11: 修订 Transcript 并识别过期 Note

**Status:** ready-for-agent

- [ ] 重新生成创建独立 Note Preview，并记录来源 Transcript revision、provider、model 和候选正文。
- [ ] 每个 Voice Session 最多一个未处理 Preview；重复请求不会创建互相竞争的候选。
- [ ] UI 清楚区分当前 Note 与 Preview，并展示主要变化及接受/拒绝动作。
- [ ] 拒绝 Preview 只关闭候选，当前 Note 和 Action Item 保持不变。
- [ ] 接受 Preview 在单个事务中替换当前 Note 投影并关闭候选。
- [ ] Preview 生成期间 Transcript 再次变化时，接受操作要求明确确认或拒绝过期候选。
- [ ] 模型可以保存 suggested title，但在 `title_edited_at` 存在时绝不覆盖 User 标题。
- [ ] 已处理和过期 Preview 由后台安全清理。
- [ ] 完整应用测试覆盖生成、重复请求、拒绝、接受、过期竞争和人工标题保护。
