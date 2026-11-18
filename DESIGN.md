# Voice Notes 产品与技术设计

状态：已确认  
范围：首版设计，不包含应用代码  
工作名称：Voice Notes（语音摘要）

## 1. 产品目标

Voice Notes 将上传的音频或视频转为带时间轴和说话人的转录稿，再生成可编辑、可分享的摘要。首版优先保证单个用户在自托管环境中完成从上传到分享的完整闭环；多账号、团队工作空间和成员协作留到后续版本，但数据归属模型从第一天支持这些能力。

### 1.1 成功标准

用户可以：

1. 通过邮箱和密码登录单用户实例。
2. 可靠上传最长 6 小时、最大 2 GB 的音频或视频。
3. 使用 OpenAI、ElevenLabs 或 Microsoft MAI-Transcribe-2 完成转录。
4. 使用 OpenAI 或 OpenAI-compatible Chat API 生成摘要。
5. 修订转录稿、说话人、摘要和结构化待办事项。
6. 搜索、导出、删除和恢复自己的内容。
7. 创建带密码、有效期和撤销能力的只读分享。
8. 通过 Docker Compose 在单机上部署、备份和恢复系统。

### 1.2 首版边界

首版只有一个可登录用户。初始化时创建该用户、个人工作空间及所有者成员关系；该用户同时是系统管理员。数据库仍保留用户、工作空间、成员关系和角色结构，不把任何业务数据直接绑定到“唯一用户”。

首版不包括：

- 多账号注册、邀请和账号切换
- 团队工作空间 UI 与多人协作
- 浏览器直接录音、实时字幕和会议机器人
- 本地语音识别
- 日历、Zoom、Teams、腾讯会议等集成
- 原生移动端和浏览器扩展
- 公开 API、API Token 和 Webhook
- 计费订阅、企业 SSO
- 文件夹、项目、跨工作空间搜索
- 多份摘要、多人实时编辑和完整版本历史
- 自动备份管理界面

## 2. 领域边界

权威术语见 [`CONTEXT.md`](./CONTEXT.md)。核心关系如下：

```mermaid
flowchart LR
  I[Instance] --> U[User]
  I --> W[Workspace]
  U --> M[Membership]
  W --> M
  W --> S[Voice Session]
  S --> R[Recording]
  S --> T[Transcript]
  T --> TS[Transcript Segments]
  S --> N[Note]
  N --> A[Action Items]
  N --> SH[Shares]
```

约束：

- 每个业务资源必须属于且只属于一个工作空间。
- 请求的工作空间解析顺序：`x-workspace-id` 请求头（前端 fetch 主动带上）→ `vn_ws` Cookie（`<audio>` 流、原生表单下载这类无法加头的请求）→ 个人工作空间兜底。少了 Cookie 这一层时，团队工作空间里的录音会在播放时 404：页面由带头的 SSR 渲染，而 `<audio>` 的 GET 落到个人工作空间，查不到对应 recording。
- 首版只有一个个人工作空间，但 API、查询和唯一约束仍显式携带 `workspace_id`。
- 一个语音会话最多有一个当前录音、一个当前转录稿和一份当前摘要。
- 一份摘要可以有多个相互独立的分享。
- 删除录音不必删除转录稿或摘要；删除语音会话会使其分享立即失效。

## 3. 用户流程

### 3.1 首次初始化

1. 未初始化实例只开放初始化页面和健康检查。
2. 用户设置邮箱、显示名和密码。
3. 系统在一个事务中创建用户、个人工作空间、所有者成员关系及系统管理员身份。
4. 初始化完成后永久关闭初始化接口。
5. 用户进入个人工作空间首页。

### 3.2 上传与处理

1. 用户选择音频或视频文件。
2. 页面显示文件信息、语言、说话人分离、预计说话人数、摘要语言和是否自动生成摘要。
3. 页面显示将使用的转录供应商和摘要供应商。
4. 客户端执行分块、可恢复上传。
5. 上传完成后创建录音，并排队执行转录阶段。
6. 转录成功后，如果启用自动摘要，则排队执行摘要生成阶段。
7. 页面通过轮询或服务端事件展示进度；首版不依赖 WebSocket。
8. 处理完成后进入语音会话详情页。

默认自动执行完整的“转录 + 摘要”流程。高级设置可关闭自动摘要。

### 3.3 修订与重新生成

- 用户可修改转录片段文字、统一重命名说话人、合并相邻片段。
- 每次转录稿修改增加 `revision`。
- 当摘要基于较旧的转录稿 revision 时，界面显示“摘要可能已过期”。
- 重新生成只创建摘要预览，不直接覆盖当前摘要。
- 用户接受预览后才替换当前摘要内容并同步待办事项；拒绝预览不改变当前摘要。

### 3.4 分享

1. 用户选择是否包含完整转录稿；默认只包含摘要。
2. 用户可设置密码和失效时间。
3. 系统生成不可猜测的分享 URL；数据库只保存 Token 哈希。
4. 每个分享具有独立密码、失效时间和撤销状态。
5. 分享页只读、设置 `noindex`。原始录音默认不提供；仅当分享者创建分享时显式勾选“允许访问原始录音”，分享页才提供受同一 Token/密码保护的音频播放。

### 3.5 删除与恢复

- “删除录音”永久删除源媒体及媒体衍生文件，但保留转录稿和摘要。
- “删除语音会话”将语音会话移入 30 天回收站，并立即撤销全部分享。
- 回收站中可以恢复或提前永久删除。
- 到达 `purge_after` 后由后台任务永久清除全部关联数据和媒体。
- 工作空间保留策略可使录音在 7/30/90/180 天后自动永久删除；默认永久保留。

## 4. 信息架构与 UI

### 4.1 主导航

- **首页**：上传入口、最近语音会话、处理中任务
- **语音会话**：搜索、标签、创建者/日期/状态筛选
- **待办事项**：跨摘要查看结构化待办
- **设置**：账号、语言、供应商、处理默认值、保留策略、实例管理

首版不单独提供“摘要库”，因为一份摘要从属于一个语音会话。只有一个工作空间时不显示工作空间切换器。

### 4.2 首页

- 页面主动作只有“上传录音”：未选文件时由拖放区本身触发选择文件，选中文件后浮层里出现“上传录音”。
- 顶部上传、录音两张采集卡默认收成单行，与右侧“进行中”卡片同高；选中文件、上传进度或展开录音时，附加控件以浮层覆盖下方内容，不把“最近的语音会话”列表顶下去。
- 首次上传显示完整处理选项；后续复用上次设置。
- 处理中任务直接显示阶段、供应商、进度、取消和重试动作。
- 空状态解释数据会发送到所选外部供应商，不使用拟人化 AI 装饰。

### 4.3 语音会话详情

桌面端：

```text
┌─────────────────────────────────────────────────────────┐
│ 标题 / 状态 / 分享 / 导出 / 更多                         │
├─────────────────────────────────────────────────────────┤
│ 播放器、波形、时间、倍速、前后 10 秒                    │
├────────────────────────────┬────────────────────────────┤
│ 转录稿                     │ 摘要                       │
│ 说话人 + 时间 + 片段       │ 概述 / 主题 / 决策 / 待办 │
│ 点击跳转，高亮当前片段     │ 富文本编辑与保存状态       │
└────────────────────────────┴────────────────────────────┘
```

窄屏改为“摘要 / 转录稿”标签页。播放器保持在内容顶部。手机端支持上传、播放、阅读和基础文本编辑，不提供复杂片段合并。

转写、摘要、思维导图各自在面板标题栏有“历史”入口：每次写入这个产物（转写完成、模型生成、手动编辑、采纳预览、恢复）都会留一份不可变快照，每类保留最近 20 份。列表按时间倒序显示版本号、来源与时间；选中一个版本在弹窗里只读查看，可“恢复为当前”——恢复本身也是一次写入，因此会生成新版本，可以再撤回。

左栏顶部的“上传 / 录音”用 shadcn Collapsible 在侧栏内展开采集面板，浮在会话列表上方：不跳转页面、不弹出模态框，也不把列表顶下去。

思维导图有两种放大方式：桌面端“放大到整页”在左侧栏以外的整个内容区铺开（会话列表仍可见），所有端都可用浏览器的窗口全屏；手机只提供全屏，并尝试锁定横屏。进入这两种模式时导图会自动缩放居中到新的画布尺寸。

### 4.4 公共分享页

只读分享页是独立的公开页面（`/share/:id`），不套用登录后的应用外壳，阅读容器宽 `min(1280px, 100%)` 居中、单栏排版。摘要与转录稿用页签（shadcn Tabs）原地切换：默认显示摘要，只有一个内容时只显示对应页签；切换不使用 `#` 锚点跳转，也不渲染未激活面板的内容。摘要正文不做提前限宽，占满容器宽度。当分享允许访问原始录音时，与应用内相同的播放条（播放/暂停、±10 秒、时钟、倍速、可拖动波形）固定在“摘要 / 转录稿”页签切换条上方（两者一起吸顶），任何页签下都可见、切换不中断播放；播放位置与转录稿联动——当前片段自动高亮并跟随滚动，点击时间戳跳转播放；音频与页面同 Token/密码凭据，页脚提示改为说明可播放录音。

### 4.5 设置

设置页只放个人与工作空间层面的内容，按两个标签分组（shadcn Tabs）：账号（资料、密码、API Token）、工作区（成员、术语/热词、问答检索）。当前标签写入 `?tab=`，刷新、深链和浏览器后退都落在同一个面板；只有当前标签的面板在服务端渲染。实例级配置不属于这里——处理供应商与用户、策略、健康一起放在管理页（§10）。

### 4.6 视觉系统

- 中性灰和暖白为基础，一个克制的靛蓝或青绿色强调色。
- 标识：圆角方块内左侧是三根波形柱、右侧是三行笔记线，表示“语音变成笔记”；单色、无渐变，字形只占内容区，因此同一份图形可直接做 favicon、侧栏和登录页的标记。`apps/web/public/logo.svg` 是母版，`apps/web/src/app/icon.svg` 是对应的 favicon，界面里用 `BrandMark` 组件以 `currentColor` 重绘。
- 使用细边框、有限阴影和清晰层级，不堆叠卡片。
- 不使用大面积渐变、玻璃拟态、夸张圆角或 AI 星光图标。
- 支持浅色、深色和跟随系统。
- 完整键盘操作、清晰焦点、WCAG AA 对比度和 reduced-motion。
- 中英文界面文案通过 i18n key 管理；转录语言与 UI 语言相互独立。

## 5. 功能规则

### 5.1 转录稿

首版能力：

- 自动语言检测和手动语言指定
- 中英文混合内容
- 说话人分离及预计人数
- 分段时间戳
- 说话人统一重命名
- 修改文字
- 合并相邻片段
- 点击片段跳转媒体时间

首版不支持拆分片段或手工调整时间边界。

### 5.2 摘要

默认章节：

1. 简短概述
2. 主题与关键观点
3. 决策事项
4. 待办事项

当前摘要使用编辑器结构化 JSON 作为权威内容，另生成纯文本和 Markdown 投影用于搜索与导出。首版只有一份当前摘要，不保留完整编辑历史。

### 5.3 待办事项

每个待办事项包含：

- 内容
- 完成状态和完成时间
- 可选截止日期
- 可选工作空间成员负责人
- 可选自由文本负责人姓名
- 在摘要中的顺序

主题、关键观点和决策只存在于摘要正文，不创建独立业务实体。

### 5.4 搜索与标签

- 搜索标题、转录稿和摘要全文。
- 支持标签、日期和处理状态筛选。
- 使用 PostgreSQL 全文搜索；中英文首版采用标准规范化与 trigram 模糊匹配，后续可增加语言专用分词。
- 搜索索引是可重建投影，不是内容权威来源。

### 5.5 导出

- Markdown 摘要
- PDF 摘要
- 纯文本转录稿
- 完整 JSON 仅用于未来账号或工作空间数据导出，不作为首版独立按钮

## 6. 处理状态机

用户可见状态由持久化处理阶段推导，不在语音会话表重复保存第二份易漂移状态。

```mermaid
stateDiagram-v2
  [*] --> Uploaded
  Uploaded --> QueuedTranscription
  QueuedTranscription --> Transcribing
  Transcribing --> QueuedSummary: success + auto summary
  Transcribing --> Completed: success + no auto summary
  Transcribing --> TranscriptionFailed: failure
  QueuedSummary --> Summarizing
  Summarizing --> Completed: success
  Summarizing --> SummaryFailed: failure
  TranscriptionFailed --> QueuedTranscription: retry
  SummaryFailed --> QueuedSummary: retry
  Transcribing --> CancelRequested
  Summarizing --> CancelRequested
  CancelRequested --> Cancelled
```

规则：

- 转录和摘要生成是两个独立、幂等、可重试阶段。
- 重试摘要阶段不重复转录。
- 取消是协作式请求；第三方调用可能无法立即中断，已经产生的费用不可撤销。
- 重试使用当时的有效供应商配置，并在执行前显示供应商和模型。
- 不进行自动跨供应商回退。
- Worker 使用租约和心跳恢复崩溃任务；超过租约的运行中尝试可重新入队。
- 每次尝试都有稳定幂等键，结果写入采用事务或 compare-and-set，避免重复完成。

## 7. 供应商架构

### 7.1 能力接口

```ts
interface TranscriptionProvider {
  validateConfig(config: ResolvedProviderConfig): Promise<ValidationResult>;
  transcribe(input: MediaInput, options: TranscriptionOptions): Promise<TranscriptResult>;
  cancel?(externalRequestId: string): Promise<void>;
}

interface SummaryProvider {
  validateConfig(config: ResolvedProviderConfig): Promise<ValidationResult>;
  generate(input: TranscriptInput, options: SummaryOptions): Promise<NoteCandidate>;
  cancel?(externalRequestId: string): Promise<void>;
}
```

首版适配器：

- `OpenAITranscriptionProvider`
- `ElevenLabsTranscriptionProvider`
- `MicrosoftMaiTranscriptionProvider`
- `OpenAISummaryProvider`
- `OpenAICompatibleSummaryProvider`

适配器负责将厂商输出规范化为领域结果；通用领域接口不暴露厂商响应对象。厂商特有设置保存在经过验证的 `options` 中，但不能改变领域结果的基本约束。

### 7.2 配置解析

配置优先级按能力分别计算：

1. 工作空间启用的配置
2. 实例默认配置
3. 无可用配置则阻止处理并给出可操作错误

实例密钥不会返回给工作空间 API。处理尝试保存供应商、模型和非敏感参数快照，但不复制密钥。密钥在数据库中使用实例主密钥进行认证加密。

### 7.3 本地识别预留

未来本地识别作为独立服务或 sidecar 实现 `TranscriptionProvider` 契约。主应用通过受控网络接口调用它；不在 Web 或 API 容器中加载模型，也不在首版数据库中加入本地模型专用字段。

## 8. 媒体存储

```ts
interface MediaStore {
  createUpload(input: UploadDescriptor): Promise<UploadHandle>;
  appendPart(handle: UploadHandle, part: MediaPart): Promise<void>;
  completeUpload(handle: UploadHandle): Promise<StoredMedia>;
  open(key: string, range?: ByteRange): Promise<ReadableStream>;
  stat(key: string): Promise<MediaStat | null>;
  delete(key: string): Promise<void>;
}
```

首版只实现 `LocalMediaStore`：

- 媒体位于 Docker 挂载卷。
- 数据库保存不透明逻辑 key，不保存宿主机绝对路径。
- 临时上传与正式媒体使用不同命名空间。
- 完成上传时原子移动到正式 key。
- 中断的上传分块按过期时间清理。
- 所有路径由服务端生成，拒绝用户提供的路径片段。

未来 `S3MediaStore` 使用相同逻辑 key 和接口，不改变业务表结构。首版明确是单节点部署，不承诺共享文件系统或多副本横向扩展。

## 9. 数据模型

所有主键建议使用 UUIDv7；时间统一保存 UTC。外键删除策略应显式声明，避免依赖数据库默认行为。

### 9.1 身份与租户

#### `users`

| 字段 | 说明 |
| --- | --- |
| `id` | 主键 |
| `email_normalized` | 唯一登录邮箱 |
| `display_name` | 显示名 |
| `locale` | UI 语言，`zh-CN` 或 `en` |
| `is_system_admin` | 实例管理员标记 |
| `disabled_at` | 禁用时间 |
| `created_at`, `updated_at` | 审计时间 |

#### `auth_identities`

| 字段 | 说明 |
| --- | --- |
| `id`, `user_id` | 身份与用户 |
| `kind` | 首版 `password`，预留 `email_magic_link`/OIDC |
| `identifier` | 规范化邮箱或外部 subject |
| `password_hash` | 仅密码身份使用，Argon2id |
| `created_at`, `last_used_at` | 审计时间 |

唯一约束：`(kind, identifier)`。

#### `auth_sessions`

保存会话 Token 哈希、用户、过期时间、撤销时间及最近使用时间。浏览器只使用 HttpOnly、Secure、SameSite Cookie。

#### `auth_tokens`

保存一次性初始化、密码重置、邮箱验证或未来魔法链接 Token 的哈希、用途和过期时间。Token 使用后立即作废。

#### `workspaces`

| 字段 | 说明 |
| --- | --- |
| `id` | 主键 |
| `kind` | `personal` / `team` |
| `name` | 名称 |
| `personal_owner_user_id` | 个人工作空间所有者；团队为空 |
| `created_by_user_id` | 创建者 |
| `created_at`, `deleted_at` | 生命周期 |

`personal_owner_user_id` 非空时必须唯一；通过约束保证个人工作空间类型一致。

#### `workspace_memberships`

| 字段 | 说明 |
| --- | --- |
| `workspace_id`, `user_id` | 联合唯一 |
| `role` | `owner` / `admin` / `member` |
| `joined_at`, `removed_at` | 生命周期 |

首版只有一个 `owner` 成员。后续团队权限矩阵：成员可编辑工作空间内容并创建分享；创建者/管理员/所有者可移入回收站；管理员/所有者可恢复、永久删除、管理成员和设置；只有所有者可移交或删除工作空间。

#### `workspace_invitations`（后续启用）

预先定义邀请邮箱、目标角色、Token 哈希、邀请人、过期/接受/撤销时间；首版不提供对应 UI 或 API。

### 9.2 设置与供应商

#### `instance_settings`

单行实例设置：初始化状态、公开注册开关（首版固定关闭）、上传大小/时长/并发限制、默认保留策略、匿名指标开关。

#### `workspace_settings`

`workspace_id` 唯一；保存默认转录语言、说话人分离、摘要语言、自动生成摘要和录音保留天数。

#### `provider_configs`

| 字段 | 说明 |
| --- | --- |
| `id` | 主键 |
| `scope` | `instance` / `workspace` |
| `workspace_id` | workspace scope 时必填 |
| `capability` | `transcription` / `summary` |
| `provider` | 已注册适配器标识 |
| `model` | 模型标识 |
| `encrypted_credentials` | 认证加密后的凭证 |
| `options_json` | 经适配器校验的非敏感设置 |
| `is_enabled` | 是否启用 |
| `created_at`, `updated_at` | 审计时间 |

每个 scope + workspace + capability 只允许一个有效配置。删除配置前检查是否有运行中尝试引用它。

### 9.3 上传与媒体

#### `upload_sessions`

保存工作空间、创建者、原文件名、声明大小、MIME、分块大小、已提交偏移或位图、临时 storage key、状态、校验和和过期时间。上传完成后不可继续写入。

#### `voice_sessions`

| 字段 | 说明 |
| --- | --- |
| `id`, `workspace_id` | 主键与归属 |
| `created_by_user_id` | 创建者 |
| `title` | 当前标题 |
| `suggested_title` | 模型建议标题 |
| `title_edited_at` | 判断能否自动采用建议 |
| `source_language` | `auto` 或语言代码 |
| `note_language` | 摘要语言 |
| `diarization_enabled` | 是否区分说话人 |
| `expected_speaker_count` | 可选预计人数 |
| `auto_summarize` | 是否自动生成摘要 |
| `created_at`, `updated_at` | 审计时间 |
| `deleted_at`, `purge_after` | 回收站状态 |

#### `recordings`

`voice_session_id` 唯一；保存 storage key、原文件名、媒体类型、字节数、时长、校验和、媒体探测结果、保留截止时间和永久删除时间。原始视频可以保留；FFmpeg 产生的规范化音频是同生命周期衍生物，不保存转码后视频副本。

媒体文件按存储键分片存放：`<MEDIA_ROOT>/<key[0]>/<key[1]>/<key>`，写入永远落在 MEDIA_ROOT。发布若更换了媒体卷挂载点（例如 `/data/media` → `/repo/data/media`），旧文件仍在旧卷里，读取会 404 并返回 `recording_missing`：

- 临时恢复：设置 `VN_MEDIA_LEGACY_ROOTS=/旧/媒体根`（逗号分隔可多个），读取会依次在旧根中按分片布局、再按扁平 `<root>/<key>` 查找；API 与 worker 都生效，重新转写也能读到文件。
- 长期修复：`pnpm --filter @voicenotes/api media:repair` 只读扫描并报告每个录音的可达性；`--search /旧/媒体根 --fix` 会把找到的文件移回 MEDIA_ROOT 的标准位置（跨卷自动退化为复制 + 删除）。无法找回的对象只能从媒体卷备份恢复。
- 播放器在 `recording_missing` 时显示「录音文件缺失，无法播放」而不是静默失败。

为什么会发生：媒体字节只存在于媒体卷里，数据库只保存不透明的 storage key。只要「卷的身份」或「容器内的挂载路径」发生变化——compose 项目名/`-p`/`COMPOSE_PROJECT_NAME` 改变导致挂上了新的空卷、`docker compose down -v` 或 `docker system prune --volumes`、Dockerfile 或环境变量改了 `MEDIA_ROOT`、在容器外直接跑 API 指到别的目录、只恢复数据库没恢复媒体卷——应用依旧健康启动，但每个会话的音频都 404。

防治：

1. 卷名固定（compose 里显式 `name: voicenotes_mediadata` 等），项目名漂移不会生成新卷。
2. 备份/恢复把数据库和媒体卷当作**一对**：`scripts/backup.sh` 同时产出 SQL 与 media 归档；恢复后跑 `scripts/integrity-check.mts`（它复用同一套 legacy 根查找规则）。
3. 启动自检：API 启动时抽样 5 个 recording，若在 `MEDIA_ROOT` 与 legacy 根里都找不到，打印 `{"event":"media_root_mismatch", ...}` 警告并给出 `media:repair` 与 `VN_MEDIA_LEGACY_ROOTS` 指引（只告警，不阻塞启动）。
4. 发布检查项：升级/迁移机器后跑一次 `pnpm --filter @voicenotes/api media:repair`（只读报告）确认 `ok == total`，再对外宣布完成。
5. 长期：把媒体放到对象存储（`MediaStore` 已经是接口，多写一个适配器即可），或用宿主 bind mount 到固定路径，让媒体不再随容器生命周期漂移。

### 9.4 转录与摘要

#### `transcripts`

`voice_session_id` 唯一；保存检测语言、当前 revision、供应商元数据和更新时间。

#### `speakers`

保存语音会话、稳定内部标识、供应商原始标签、用户显示名和排序。统一重命名只修改 speaker，不批量重写片段。

#### `transcript_segments`

保存 transcript、speaker、序号、`start_ms`、`end_ms`、文本和用户编辑时间。约束 `start_ms >= 0`、`end_ms > start_ms`，并对 `(transcript_id, ordinal)` 建唯一索引。

#### `notes`

`voice_session_id` 唯一；保存编辑器 JSON、Markdown/纯文本投影、`generated_from_transcript_revision`、生成供应商元数据、最后编辑时间。是否过期由 transcript revision 比较得出。

#### `note_previews`

保存候选编辑器 JSON、待办候选、来源 transcript revision、创建时间、接受/拒绝时间。每个语音会话最多一个未处理预览。

#### `action_items`

保存 note、内容、可选 `assignee_user_id`、可选自由文本负责人、可选截止日期、完成时间和排序。负责人两种形式可以同时为空，但不能同时被解释为不同负责人。

#### `tags` / `voice_session_tags`

标签在工作空间内名称唯一；关联表使用 `(voice_session_id, tag_id)` 联合主键，并校验两者属于同一工作空间。

### 9.5 分享、通知与搜索

#### `shares`

保存 voice session、创建者、Token 哈希、可选密码哈希、`include_transcript`、`include_audio`（是否允许公开播放原始录音，默认不允许）、失效时间、撤销时间、最后访问时间和访问计数。Share Token 使用高熵随机值；明文只在创建响应中出现。

#### `notifications`

保存用户、类型、结构化 payload、已读时间和创建时间。payload 只含资源 ID 和安全摘要，不含完整内容。

#### `voice_session_search`

每个语音会话一行，保存标题、转录纯文本、摘要纯文本及 `tsvector`。通过后台任务更新，可从权威表完全重建。

### 9.6 处理、用量与审计

#### `processing_stages`

每个语音会话和阶段类型唯一。保存 `transcription`/`summary`、当前状态、取消请求时间、成功 attempt、输出 revision 和更新时间。

#### `processing_attempts`

保存阶段、attempt number、幂等键、供应商配置引用、供应商/模型/非敏感设置快照、外部请求 ID、状态、租约、心跳、错误代码、安全错误摘要及起止时间。唯一约束 `(processing_stage_id, attempt_number)` 和 `idempotency_key`。

#### `usage_records`

保存工作空间、语音会话、处理尝试、供应商、能力、音频秒数、请求/响应 Token、估算成本和记录时间。首版只记录和展示，不据此阻止处理。

#### `audit_events`

记录操作者、workspace、动作、资源类型/ID、结果和时间；不记录正文、密钥或分享 Token。重点覆盖供应商配置、分享、删除、恢复和系统设置变更。

## 10. API 设计

API 使用 `/api/v1` 前缀，但首版仅供官方 Web 使用，不承诺第三方兼容性。

（实现现状：路径不带版本前缀，即 `/api/...`。文档以路由表为唯一事实来源——`GET /api/openapi.json` 从 Fastify 已注册路由生成 OpenAPI 3.1 文档，需要登录会话；`apps/api/src/openapi/route-docs.ts` 提供分组、摘要与主要接口的请求/响应 schema，`test/openapi.test.ts` 保证没有未登记的路由。Web 端 `/docs` 用 Scalar 渲染这份文档，配色跟随应用主题，并关闭 CDN 字体、遥测与 Scalar 的 AI/MCP 在线功能。）

### 10.1 初始化与认证

- `GET /setup/status`
- `POST /setup/initialize`
- `POST /auth/login`
- `POST /auth/logout`
- `GET /auth/me`
- `POST /auth/password/forgot`
- `POST /auth/password/reset`

### 10.2 上传与语音会话

- `POST /uploads`：创建上传会话
- `HEAD /uploads/:id`：查询已提交进度
- `PUT /uploads/:id/parts/:part`：提交分块
- `POST /uploads/:id/complete`：校验并创建语音会话
- `DELETE /uploads/:id`：放弃临时上传
- `GET /voice-sessions`
- `GET /voice-sessions/:id`
- `PATCH /voice-sessions/:id`
- `DELETE /voice-sessions/:id`：移入回收站
- `POST /voice-sessions/:id/restore`
- `DELETE /voice-sessions/:id/permanent`
- `DELETE /voice-sessions/:id/recording`

所有 workspace 资源路由从认证上下文解析工作空间，并在仓储查询中同时匹配资源 ID 与 `workspace_id`；不能先按 ID 查询再做事后授权。

### 10.3 处理与内容

- `POST /voice-sessions/:id/transcription/retry`
- `POST /voice-sessions/:id/summary/generate`
- `POST /voice-sessions/:id/processing/cancel`
- `PATCH /transcript-segments/:id`
- `POST /transcript-segments/merge`
- `PATCH /speakers/:id`
- `PATCH /notes/:id`
- `POST /notes/:id/previews/:previewId/accept`
- `DELETE /notes/:id/previews/:previewId`
- `POST/PATCH/DELETE /notes/:id/action-items`

内容更新使用乐观并发版本；冲突返回当前 revision，禁止静默覆盖。

### 10.4 分享、标签与导出

- `GET/POST /voice-sessions/:id/shares`
- `PATCH/DELETE /shares/:id`
- `GET /s/:token`：公开分享入口
- `POST /s/:token/unlock`
- `GET/POST/PATCH/DELETE /tags`
- `POST /voice-sessions/:id/tags/:tagId`
- `GET /voice-sessions/:id/export?format=markdown|pdf|transcript-text`

### 10.5 设置与管理

- `GET/PATCH /settings/profile`
- `GET/PATCH /workspaces/:id/settings`
- `GET/PUT /provider-configs/:capability`
- `POST /provider-configs/:capability/validate`
- `GET/PATCH /admin/instance`
- `GET /admin/health`
- `GET /admin/usage`
- `GET /admin/processing-attempts`
- `POST /admin/processing-attempts/:id/retry`

管理 API 不提供浏览用户正文的常规入口。

## 11. 权限模型

首版只有唯一用户，但服务层从第一天调用统一授权策略。

| 动作 | Owner | Admin（未来） | Member（未来） |
| --- | --- | --- | --- |
| 查看与编辑工作空间内容 | 是 | 是 | 是 |
| 创建、撤销分享 | 是 | 是 | 是 |
| 将自己创建的会话移入回收站 | 是 | 是 | 是 |
| 删除他人创建的会话 | 是 | 是 | 否 |
| 恢复或永久删除 | 是 | 是 | 否 |
| 管理成员和供应商 | 是 | 是 | 否 |
| 修改保留策略 | 是 | 是 | 否 |
| 移交或删除工作空间 | 是 | 否 | 否 |

系统管理员权限与工作空间角色分离。系统管理员可以管理实例策略、服务健康和账号状态，但不获得读取工作空间正文的隐式权限。

## 12. 安全与隐私

- 密码使用 Argon2id；会话和一次性 Token 只保存哈希。
- API 密钥使用环境提供的主密钥进行 AEAD 认证加密，并支持密钥版本字段。
- 分享密码独立哈希；分享 Token 至少 256 bit 随机熵。
- 登录、分享解锁、上传创建和处理重试均限流。
- 浏览器会话使用 HttpOnly、Secure、SameSite Cookie；状态变更使用 CSRF 防护。
- 上传先写隔离临时区，通过 magic bytes 和 FFmpeg 探测，不信任扩展名或 MIME 声明。
- FFmpeg 与 Worker 以非 root 用户运行，设置 CPU、内存、时长和进程限制。
- 媒体下载要求授权并支持受控 Range；不能直接暴露数据卷路径。
- 日志、通知、审计和异常追踪不记录音频、转录正文、摘要正文、密码、API 密钥或分享 Token。
- 分享页返回 `X-Robots-Tag: noindex, nofollow`，并避免第三方分析脚本。
- 默认关闭产品遥测；匿名运行指标必须由系统管理员显式开启。

## 13. 通知

首版提供应用内通知中心：

- 转录失败
- 摘要生成失败
- 保留策略即将删除录音（可配置提前提醒）
- 导出完成或失败

SMTP 配置后支持密码重置和处理失败邮件；“处理完成”邮件默认关闭，可由用户开启。首版不支持 Slack、企业微信或 Webhook。

## 14. Docker Compose

```text
services:
  web       Next.js UI
  api       Fastify API、上传和媒体授权读取
  worker    BullMQ、供应商调用、FFmpeg、导出和清理
  postgres  权威数据
  redis     队列、租约、短期限流状态
  caddy     可选 HTTPS 反向代理

volumes:
  postgres-data
  media-data
  redis-data（可选；队列恢复仍以数据库状态为准）
```

交付要求：

- `docker compose up -d` 后可通过初始化页面完成设置。
- `.env.example` 列出数据库、Redis、会话密钥、凭证加密主密钥、公开 URL、SMTP 和限制项。
- Web、API、Worker、PostgreSQL、Redis 都有健康检查。
- 数据库 migration 在明确的单次启动任务中执行，避免多个容器并发迁移。
- 提供 PostgreSQL `pg_dump`/恢复和媒体卷归档/恢复步骤。
- 恢复文档要求数据库与媒体备份处于一致时间点，并提供恢复后完整性检查。
- 可选 Caddy 示例负责 TLS；应用本身信任显式配置的反向代理，不盲目信任任意转发头。

## 15. 可观测性与运维

- 结构化日志携带 request ID、voice session ID、stage ID 和 attempt ID，不含正文。
- 健康检查区分存活与就绪；就绪检查数据库、Redis、媒体目录读写能力。
- 管理页按四个标签分组（shadcn Tabs）：用户、处理供应商、审计日志、系统状态（服务健康、用量、处理队列）。处理供应商是实例级配置，从设置页移到这里，只有系统管理员能改。当前标签写入 `?tab=`，只有当前标签的数据在服务端读取和渲染；公开注册策略在任一标签都会读取，兼作整页的访问检查，非管理员无论深链到哪个标签都回到首页。
- 清理任务覆盖过期上传、到期录音、回收站和已处理摘要预览。
- 用量记录不作为首版计费依据。
- 供应商健康只通过显式配置验证或实际请求结果判断，不后台发送含用户数据的探测请求。

## 16. 测试策略

### 单元测试

- 供应商输出规范化
- 配置继承与密钥遮蔽
- 处理状态转换和幂等性
- 保留策略与 purge 时间
- 分享访问、密码、失效和撤销规则
- 权限策略

### 集成测试

- PostgreSQL migration 和约束
- Redis/BullMQ 重试、租约和崩溃恢复
- LocalMediaStore 分块上传、Range、原子完成和清理
- FFmpeg 探测失败与资源限制
- Provider fake server 覆盖成功、超时、限流和畸形响应

### 端到端测试

- 初始化 → 登录 → 上传 → 转录 → 摘要 → 编辑 → 分享
- 中断并恢复上传
- 转录失败后重试且不重复创建内容
- 修改转录稿后生成预览并接受
- 分享密码、到期、撤销和 noindex
- 删除录音、回收站恢复和永久清除
- 中英文 UI、键盘操作和窄屏布局

真实供应商测试使用手动或受控 CI 凭证，不进入默认测试套件。

## 17. 实施阶段

### 阶段 1：首版单用户闭环

1. Compose、数据库、初始化和认证
2. 工作空间归属与统一授权层
3. LocalMediaStore 和可恢复上传
4. 转录供应商、处理状态机和转录编辑
5. 摘要供应商、摘要编辑和待办事项
6. 搜索、标签、分享、导出和生命周期
7. 管理、通知、可观测性、备份文档和发布验证

### 阶段 2：多账号个人工作空间

- 开放注册或管理员创建账号
- 每个用户自动创建个人工作空间
- 用户禁用、密码重置和账号删除流程
- 跨用户资源隔离测试

### 阶段 3：团队工作空间

- 团队创建、邀请和成员管理
- Owner/Admin/Member 权限启用
- 工作空间切换器
- 内容创建者删除规则和所有权移交

## 18. 关键风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 大文件上传失败 | 分块、可恢复上传；临时区过期清理 |
| 外部供应商响应差异 | 能力型适配器和规范化领域结果 |
| 重试造成重复费用或重复内容 | 幂等键、持久化阶段、attempt CAS |
| 用户编辑内容被模型覆盖 | 摘要预览确认；乐观并发 revision |
| 单节点磁盘耗尽 | 配额、磁盘监控、保留策略和删除任务 |
| 分享泄露 | 高熵 Token、Token 哈希、密码、失效、撤销、限流 |
| 提前单用户实现形成迁移债务 | 所有资源从第一天归属 workspace；统一授权策略 |
| 未来 S3 或本地模型侵入业务逻辑 | MediaStore 与 Provider 能力接口 |

## 19. 首版验收条件

首版可以发布的最低条件：

- 全新 Compose 环境能够初始化、重启、备份并恢复。
- 唯一用户能够完成支持格式文件的可恢复上传。
- OpenAI、ElevenLabs 和 Microsoft MAI-Transcribe-2 转录适配器至少各通过一条真实凭证验收路径。
- OpenAI 与 OpenAI-compatible 摘要适配器通过验收。
- 所有处理阶段可观察、可取消、可安全重试。
- 转录编辑、摘要预览、待办、搜索、分享和导出形成完整闭环。
- 删除录音、回收站和保留策略能够清理数据库与实际文件。
- 分享访问不泄露音频、密钥、内部 ID 或其他工作空间内容。
- 中英文、窄屏、键盘和 reduced-motion 覆盖自动化或人工发布检查。
- 没有任何业务表依赖“系统永远只有一个用户”的假设。
