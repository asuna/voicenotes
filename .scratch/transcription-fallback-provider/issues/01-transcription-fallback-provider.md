# 01: 自动重试并在多次失败后切换到备用转录供应商

**What to build:** 主转录供应商连续失败时自动重试；重试预算用尽后改用备用供应商，并让 AssemblyAI 可以作为主或备用转录供应商配置。

**Blocked by:** none

**Status:** resolved

- [x] Provider Configuration 增加 `primary` / `fallback` 两个角色；fallback 仅对 transcription capability 有效。
- [x] 备用供应商按角色独立解析：Workspace override → Instance default，与主供应商互不影响；删除其一不影响另一个。
- [x] AssemblyAI 注册为转录供应商：上传音频 → 提交任务 → 轮询结果，规范化为同一 Transcript Segment 模型，并支持说话人、语言、热词与超时。
- [x] 设置页提供独立的「转录备用」表单，可验证、保存、清除，并复用凭证加密与不回显规则。
- [x] 可重试错误先重试主供应商（默认 2 次）；认证失败、请求被拒、无可识别语音等重复也不会成功的错误直接切换备用。
- [x] 备用供应商失败或未配置时，阶段按原逻辑失败并仅在此时创建失败通知。
- [x] Processing Attempt 记录实际运行的供应商；Transcript 与版本快照记录实际使用的供应商和模型。
- [x] 手动重试 / 重新转录从主供应商开始并重置重试预算。
- [x] Provider adapter 契约测试、配置 API 测试与完整应用链路测试覆盖自动切换。

## Answer

- `provider_configs` 增加 `role`（`primary` / `fallback`），唯一键改为
  `(config_key, capability, role)`；`packages/db/drizzle/0028_provider_fallback_role.sql`。
  `processing_stages.failure_count` 记录本轮连续失败次数，成功/手动重试/重新转录时清零。
- `resolveProviderConfig(db, cipher, workspaceId, capability, role)` 按角色解析；
  `/api/settings/provider-configs` GET/PUT/DELETE 与 `/api/settings/effective`
  接受 `role` 并返回 `transcriptionFallback`。非 transcription capability 使用
  fallback 角色返回 `validation_error`。
- `assemblyAiTranscriptionAdapter`：`POST /v2/upload`（原始字节）→
  `POST /v2/transcript`（`speech_models`、`language_code`、`speaker_labels`、
  `speakers_expected`、`keyterms_prompt`）→ 轮询 `GET /v2/transcript/:id`；
  utterances/words 规范化为统一 segment 模型，`status=error` 映射为
  `provider_invalid_request`，空文本映射为 `provider_no_speech`。
- `lib/transcription-fallback.ts` 定义策略与环境变量：
  `VN_TRANSCRIPTION_FALLBACK_AFTER`（默认 2，即第 3 次尝试改用备用）、
  `VN_TRANSCRIPTION_RETRY_DELAY_MS`（默认 2000）。可重试错误重试同一供应商；
  不可重试错误或预算用尽时把 `provider_snapshot.role` 切到 `fallback` 并重新入队。
  备用供应商再失败即进入最终失败路径。
- 测试：AssemblyAI adapter 契约（4 项场景 + 错误映射）、供应商配置 fallback
  CRUD/解析/校验、完整应用链路（openai 不可达 → 两次失败 → AssemblyAI 成功，
  3 条 attempt 记录实际供应商）。
