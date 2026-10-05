# 02: 配置转录与摘要供应商

**What to build:** System Administrator 可以在设置中分别验证并保存 Instance 默认 Transcription Provider 和 Summary Provider，使后续处理明确知道使用哪个供应商和模型，同时不暴露凭证明文。

**Blocked by:** 01: 初始化单用户 Voice Notes

**Status:** ready-for-agent

- [ ] 设置界面分别展示 transcription 与 summary 两种 capability，不能把两者合并成一个隐式供应商选择。
- [ ] 可选择 OpenAI、ElevenLabs 或 OpenAI-compatible 对应的已注册 capability，并填写模型、endpoint、凭证和高级选项。
- [ ] 保存前通过 provider adapter 验证必填配置并返回安全、可操作的错误。
- [ ] 凭证使用版本化 Instance 主密钥进行认证加密，数据库、响应、日志和错误中均无明文。
- [ ] 已保存凭证只能被替换或清除，界面和 API 不回显原值。
- [ ] 有效配置按 Workspace override、Instance default 的顺序分别解析；首版 Personal Workspace 可以使用 Instance default。
- [ ] 无有效配置时，上传界面明确说明缺失 capability，不能创建注定失败的处理流程。
- [ ] 受控 provider 模拟端点覆盖验证成功、认证失败、超时和畸形响应。
- [ ] 新增设置 UI 遵循共享双语、主题、窄屏、键盘与无障碍基线。
