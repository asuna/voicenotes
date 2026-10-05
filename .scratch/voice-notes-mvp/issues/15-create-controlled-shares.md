# 15: 创建受控 Share

**What to build:** User 可以为 Note 创建多个独立只读 Share，按接收者控制是否包含 Transcript、密码和有效期，并随时撤销访问。

**Blocked by:** 09: 使用 OpenAI 生成并编辑 Note

**Status:** ready-for-agent

- [ ] 创建 Share 默认只发布 Note，只有显式选择时包含完整 Transcript，永不包含 Recording。
- [ ] 同一 Note 可创建多个 Share，每个具有独立的 Token、密码、有效期和撤销状态。
- [ ] Share Token 至少具备 256 bit 随机熵，数据库只保存哈希，URL 不暴露内部资源 ID。
- [ ] 可选 Share 密码使用专用密码哈希；错误密码和解锁请求受到速率限制。
- [ ] 匿名阅读者无需 User 即可访问有效 Share，失效或撤销后立即不可访问。
- [ ] User 可查看 Share 的状态、创建时间、最后访问时间和访问次数，并单独撤销。
- [ ] Share 页面只读、设置 noindex/nofollow，不加载第三方分析脚本。
- [ ] Share 读取只返回明确发布的当前内容，不能通过参数扩展到其他 Workspace 资源。
- [ ] 完整应用测试覆盖默认最小披露、显式 Transcript、多 Share、密码、限流、失效和撤销。
