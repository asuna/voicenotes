# 16: 导出 Note 与 Transcript

**What to build:** User 可以把当前已保存的 Note 导出为 Markdown 或 PDF，并把 Transcript 导出为纯文本，以便在其他工具中继续使用或分享稳定文档。

**Blocked by:** 05: 使用 OpenAI 生成第一个 Transcript; 09: 使用 OpenAI 生成并编辑 Note

**Status:** ready-for-agent

- [ ] Markdown 导出反映当前已保存 Note 的标题、段落、列表和 Action Item 表达。
- [ ] PDF 导出提供可读、稳定的中英文版式，并处理分页和长内容。
- [ ] Transcript 纯文本导出按时间顺序包含 Speaker、时间和文字。
- [ ] 导出读取当前权威版本；未保存编辑、旧 Note Preview 或搜索投影不能污染结果。
- [ ] Recycle Bin、已永久删除或未授权 Voice Session 不可导出。
- [ ] 耗时导出可异步执行并显示处理中、完成或失败状态。
- [ ] 导出错误使用安全文案和 request ID，不泄露内部路径或供应商内容。
- [ ] 文件名经过安全规范化并可在常见浏览器中正确下载。
- [ ] 完整应用测试验证三种格式、中文内容、当前版本、失败通知和授权拒绝。
