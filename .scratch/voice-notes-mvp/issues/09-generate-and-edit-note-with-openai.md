# 09: 使用 OpenAI 生成并编辑 Note

**What to build:** Transcript 完成后，系统可通过 OpenAI Summary Provider 自动生成一份结构化当前 Note，User 可以阅读、富文本编辑并安全保存。

**Blocked by:** 02: 配置转录与摘要供应商; 05: 使用 OpenAI 生成第一个 Transcript

**Status:** ready-for-agent

- [ ] 自动纪要开启时，Transcript 成功后创建独立 summary Processing Stage；关闭时保留手动生成入口。
- [ ] UI 展示等待生成、生成中、生成失败和已完成状态，summary 失败不影响 Transcript。
- [ ] OpenAI adapter 从 Transcript 生成包含概述、主题与关键观点、决策和待办章节的候选结果。
- [ ] 每个 Voice Session 最多一份当前 Note；编辑器结构化 JSON 是权威正文，Markdown 和纯文本为投影。
- [ ] Note 记录生成所用 Transcript revision、provider 和 model。
- [ ] User 可编辑标题、段落和列表，并看到保存中、已保存和冲突状态。
- [ ] Note 更新使用乐观并发；版本冲突返回当前版本且不静默覆盖。
- [ ] 详情页桌面双栏、窄屏标签页、键盘及辅助技术均可阅读和编辑 Note。
- [ ] 完整应用测试覆盖自动生成、手动生成、失败后仅重试 summary 和并发编辑冲突。
