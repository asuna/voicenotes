# 11: 修订 Transcript 并识别过期 Note

**What to build:** User 可以纠正 Transcript 和 Speaker；系统通过 revision 判断当前 Note 是否基于旧内容，并提示需要重新生成而不自动覆盖任何人工编辑。

**Blocked by:** 06: 联动播放 Recording 与 Transcript; 09: 使用 OpenAI 生成并编辑 Note

**Status:** ready-for-agent

- [ ] User 可修改 Transcript Segment 文字，并通过乐观并发防止覆盖较新修改。
- [ ] User 可设置 Speaker 显示名，修改立即应用于该 Speaker 的全部 Segment。
- [ ] User 可合并同一 Transcript 中相邻且时间顺序有效的 Segment；无效合并返回明确错误。
- [ ] 每次文字、Speaker 或合并修改都增加 Transcript revision。
- [ ] 当 Note 的生成 revision 小于当前 Transcript revision 时，UI 显示“可能已过期”。
- [ ] 过期提示不自动改变 Note 正文，也不自动调用 Summary Provider。
- [ ] 编辑后点击 Segment 仍能正确跳转 Recording 时间轴。
- [ ] 首版不提供 Segment 拆分或人工时间边界调整入口。
- [ ] 完整应用测试覆盖编辑、重命名、合并、并发冲突、revision 与过期提示。
