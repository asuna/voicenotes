# 13: 提取并管理 Action Item

**What to build:** User 可以从 Note 获得结构化 Action Item，编辑负责人和截止日期、完成或重新打开，并在独立待办视图中跨 Note 管理承诺。

**Blocked by:** 09: 使用 OpenAI 生成并编辑 Note; 12: 通过 Note Preview 安全重新生成

**Status:** ready-for-agent

- [ ] Summary Provider 结果可包含结构化候选 Action Item，而主题、观点和决策仍只存在于 Note 正文。
- [ ] Action Item 保存内容、顺序、可选截止日期、完成时间、可选 User 负责人和可选自由文本负责人。
- [ ] User 可创建、编辑、排序、完成、重新打开和删除 Action Item。
- [ ] 待办页面可跨 Note 按完成状态和截止日期筛选，并链接回来源 Voice Session。
- [ ] 首版唯一 User 可作为负责人，同时支持未成为 Workspace Member 的自由文本姓名。
- [ ] 接受 Note Preview 前明确展示将新增、更新或移除的 Action Item，以及已有人工修改的影响。
- [ ] 接受 Preview 时 Note 与 Action Item 在同一事务中更新；失败不会留下半套结果。
- [ ] UI 在桌面、窄屏、键盘和中英文环境均可操作。
- [ ] 完整应用测试覆盖提取、人工 CRUD、筛选、完成/重开和 Preview 替换确认。
