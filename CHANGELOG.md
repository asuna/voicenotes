# voicenotes

## 0.5.1

### Patch Changes

- e9e36fa: zh: 管理页新增「运行日志」：实例管理员可以按时间、级别、方法、路径、状态码和错误码查接口请求记录与处理失败记录。另外修好了「图片摘要一直被拒绝生成」——之前只要还有未处理完的摘要任务就会要求稍后再试，现在只在确实有任务在运行时才等待。
  en: The administration page gains a Runtime logs tab where the instance administrator can search request and failed-processing records by time, level, method, path, status and error code. Generating a summary card also stops being refused while a finished summary stage is still lying around; it now waits only for work that is genuinely running.
- 6227d68: zh: 供应商出问题更好查也更好修：管理页「系统 → 诊断」可以随时打开「供应商调试日志」，在容器日志里看到供应商返回的错误内容（已脱敏，不落库、不显示在页面上）。同时：模型返回的内容不完整时会说明缺了什么；脑图与图片摘要手动生成失败会给出具体原因，而不是「内部错误」；预览生成失败后不再一直停在「正在生成」，可以直接重新生成。
  en: Investigating a provider is easier: System → Diagnostics in the administration page turns on provider diagnostics at any time, so the container log shows what the provider actually answered (redacted, never stored or shown in the UI). A model answer that comes back incomplete now says what is missing instead of failing silently, manual mind-map and summary-card generation reports the real reason instead of "internal error", and a failed preview no longer stays stuck on "generating" — it can simply be generated again.
- 81e98b0: zh: 摘要供应商的「测试」现在会真实调用一次模型，地址、模型或权限不对会当场报出来，而不是等生成时才失败；网络不通时也会说明具体原因。
  en: Testing a summary provider now sends one real completion, so a wrong URL, model or permission fails at the test instead of at generation time; a network failure names its cause instead of just "could not be reached".

## 0.5.0

### Minor Changes

- 4880ee5: zh: 新增「图片总结」：摘要模型在生成摘要的同时产出海报式卡片内容（标题 + 短要点），会话阅读栏新增独立 tab 渲染成竖版图片卡片，可一键保存为 PNG、重新生成，并像摘要/思维导图一样保留历史版本。区别于节点式的思维导图。
  en: New "Image summary": the summary model now also returns poster content (headline + short one-line items) alongside the note. The reading pane gains a dedicated tab that renders it as a portrait SVG card, downloadable as PNG, regenerable, with its own version history — a poster sibling to the node-based mind map.

### Patch Changes

- 93764f1: zh: 问答页支持导出对话：Markdown / 纯文本 / PDF / Word / HTML 五种格式（与转写导出同一套渲染器，字幕格式除外），导出的文档按 Q1/A1 编号排布，并带上每条回答的引用来源。
  en: Ask conversations can now be exported as Markdown, plain text, PDF, Word or HTML — the same renderers as the transcript export, minus subtitles. The document numbers the turns Q1/A1 and lists each answer's cited sources.
- 93764f1: zh: 问答对话不再因为点引用跳转而丢失：从引用跳到转写/摘要（或整页刷新）后回到「问答」，之前的提问、回答和输入框里没发出去的草稿都还在。对话按会话（或工作区）存在 sessionStorage 里，只在本浏览器标签页有效。
  en: An Ask conversation survives jumping through a citation: after opening the transcript or note a citation points at (or a full reload), returning to the Ask tab keeps the previous questions, answers and the unsent draft. The chat is kept in sessionStorage per session (or per workspace), scoped to the browser tab.
- 003146c: zh: 修问答页面的引用样式不统一：转录引用（跳转按钮）此前带着浏览器默认按钮外观，在同一句话里和笔记引用（链接）、无效引用（纯文本）长得不一样。现在三种引用共用 `.ask-citation`（强调色小字、悬停下划线、按钮重置默认外观）。顺带修了代码里的 `[8]` 会被误当引用、渲染成转义后的 Markdown 链接文本的问题。
  en: Ask answers now render every inline citation the same way. Transcript citations are seek buttons, note citations are links and unknown markers are plain text, but only the button kept the browser's default chrome, so markers in one sentence looked different; all three now share `.ask-citation` (small accent text, underline on hover, button chrome reset). A `[8]` inside inline code is no longer mistaken for a citation and rendered as raw escaped Markdown link text.
- 74eac05: zh: 问答引用把「文本」和「录音」拆成两个动作：正文里的 [n] 只跳文本（摘要段落高亮 / 转写定位），下方每条来源旁多一个 ▶ 时间 chip 专门听录音。摘要类引用原本没有时间可跳，现在服务端会把摘要片段与转写逐段比对（与思维导图同一套逐字/近似匹配，阈值更严，不插值），能在录音里定位到的摘要片段就带上时间，`▶ 12:05` 点一下即定位播放。
  en: Ask citations now separate the text from the recording: an inline `[n]` opens the text it came from (the note excerpt, or the transcript at that moment), and each listed source gains a `▶ 12:05` chip that plays that passage. Note passages had no timing at all, so the server now matches them against the transcript segments with the mind map's tiered matcher at a stricter bar and without interpolation — a passage it can anchor carries the moment, and the audio chip seeks the player to it.
- e68f99b: zh: 修问答「引用来源」和正文对不上：检索会把多条段落交给模型，但回答通常只引用其中两三条，之前面板会把检索到的段落全部列出来（正文 2 个引用、下面 15 条来源）。现在只列回答里真正用 `[n]` 引用到的段落；回答一个都没引用时才退回展示完整检索列表。导出对话时的引用清单也同步只看被引用的段落。
  en: The Ask sources panel no longer claims more sources than the answer uses. Retrieval hands the model several passages but an answer typically cites two or three, so the panel used to list them all (two citations in the text, fifteen sources below). Only the passages an answer actually marks with `[n]` are listed now, falling back to the full retrieval set when the answer cites nothing; the exported conversation's source list follows the same rule.
- 2df4c84: zh: 问答输入框右侧的「提问」按钮改为与输入框垂直居中对齐，输入多行变高后按钮仍在中间，而不是贴在底部。
  en: The Ask send button now sits at the vertical centre of the composer field instead of its bottom edge, and stays centred when the field grows with a multi-line question.
- 96716c2: zh: 问答「引用来源」只列被引用的片段后，其余检索片段仍然保留在下面「显示其余 N 条」里：展开就能看到全部检索片段，转写片段点一下仍会跳到对应录音时刻，所以想听某个结论对应的录音不会因为过滤而丢掉入口。
  en: The cited-sources list stays honest without losing the audio: the passages retrieval found but the answer did not quote remain behind a "show N more" toggle under the answer, and its transcript chips still seek the player — so a conclusion can always be played back.
- 141ee75: zh: 「图片总结」换成杂志/报刊风：固定暖米色纸张、衬线大标题、等宽小标签、细线分隔、编号目录与编号要点，行动项进底部通栏深色条；四款版式各有自己的配色（靛/松绿/赭石/朱红），排布依旧每次不同。要点现在可以带一行补充说明（模型额外产出 detail，≤30 字），旧卡片的一行要点与旧数据照常渲染。
  en: The image summary is now an editorial print: warm paper stock, serif masthead, mono label chips, hairline rules, a numbered table of contents and a numbered points index, with the follow-ups in a full-bleed dark footer band. Each of the four layouts keeps its own colourway (indigo, teal, amber, vermilion) and still re-lays the card on every regeneration. Points can now carry a one-line supporting detail (the model returns a `detail`, ≤30 characters); older cards and older rows keep rendering with their single-line points.
- d964afe: zh: 「图片总结」的内容结构定成五块：主题（标题）、大纲（章节编号）、金句（转录里的原话逐字摘录）、要点（章节下的一行要点）和行动项（带负责人或截止时间，仅当转录里说了）。金句与行动项是新增字段，旧版卡片没有它们也能照常渲染；四款版式都会把这些内容画出来，只是排布不同。
  en: The image summary now carries five content blocks: the topic (headline), the outline (numbered chapters), the golden lines (quotes copied verbatim from the transcript), the points (one line per section item) and the action items (with an owner or deadline only when the transcript states one). Quotes and actions are new fields, older cards without them still render, and every layout draws all five blocks — only their arrangement changes.
- b647276: zh: 「图片总结」不再每次都长一个样：摘要模型会为每张卡片挑一款版式（标题压顶单列 / 左右分栏 + 大数字 / 时间线 / 强调式横幅）和一套强调配色，重新生成时服务端强制换到下一种版式与配色，所以同一场会话每次都能得到排版不同的海报。
  en: The image summary is no longer the same card every time: the summary model picks a layout template (stacked, split with big-number tiles, timeline, or a spotlight band) and an accent palette per card, and the server rotates both away from the previous card on every regeneration — so the same session yields a differently laid-out poster each time.
- 2eac28a: zh: 供应商调用的超时现在真的会生效：摘要/转写此前用 `cancel signal ?? 超时 signal`，流水线传了取消信号，10 分钟上限就被整个绕过；现在取消与预算合并成一个 `AbortSignal`，超时也能覆盖读取响应体（慢速吐 body 会按超时处理，不再误报「响应无法解析」）。问答流式回答改成「总预算 + 空闲超时」双阈值：只有真正的内容增量会重置空闲计时，供应商只发 keep-alive 时会被中断。所有预算都可用环境变量调整：`VN_SUMMARY_TIMEOUT_MS`、`VN_TRANSCRIPTION_TIMEOUT_MS`、`VN_ASK_TIMEOUT_MS`、`VN_ASK_IDLE_TIMEOUT_MS`、`VN_EMBEDDING_TIMEOUT_MS`。
  en: Provider timeouts now actually apply. Summary and transcription calls combined the caller's cancel signal and the budget with `signal ?? timeout`, so a stage cancel signal silently disabled the ten-minute cap; cancel and budget are now one combined `AbortSignal`, and the budget covers reading the response body too (a slow body is a timeout instead of a "malformed response"). Streamed answers use two budgets — a hard cap plus an idle guard that only real deltas reset, so keep-alive comments cannot hold a stalled answer open. Every budget is configurable: `VN_SUMMARY_TIMEOUT_MS`, `VN_TRANSCRIPTION_TIMEOUT_MS`, `VN_ASK_TIMEOUT_MS`, `VN_ASK_IDLE_TIMEOUT_MS`, `VN_EMBEDDING_TIMEOUT_MS`.
- 02c3679: zh: 修复会话页左侧栏会话列表出现横向滚动条的问题：创建时间并入标题下方的元信息行（悬停可看完整日期），改为单列表格布局，过长会话标题以省略号截断。
  en: Fix a horizontal scrollbar in the sessions sidebar list: the created time now folds into the meta line under the title (hover shows the full date), the table is single-column, and overly long session titles ellipsize instead of widening the rail.

## 0.4.9

### Patch Changes

- e62df74: zh: 问答页空状态改为整块垂直居中：输入框、猜你想问与提示一起落在面板中央，不再贴着底部；工作区问答不再重复显示标题说明。引用来源里的转录条目只显示时间（如「0:12」），会话内点击即跳转播放器到该时间；工作区问答点击则打开该会话的转写页并直接定位到那一刻（链接带 `?t=<毫秒>`）。
  en: The Ask page's empty state now centres as one block — composer, suggestions and hint sit in the middle of the panel instead of hugging the bottom — and the workspace scope no longer repeats its heading there. Transcript sources show just their time ("0:12"): clicking one seeks the player inside a session, and from the workspace opens the session's transcript with the playhead already at that moment (the link carries `?t=<ms>`).
- 266cb4d: zh: 问答输入框内的提示文字与输入内容现在在框内垂直居中（上下内边距对称、禁止手动拖拽缩放），并会随问题长度自动变高（最高 40vh），发送后自动缩回一行。
  en: The Ask composer now centres its placeholder and typed text vertically (symmetric padding, manual resizing disabled) and grows with the question up to 40vh, shrinking back to one line after sending.
- f6efe7b: zh: 问答里点击「摘要」类引用后，跳到该会话的摘要页并高亮被引用的段落（引用片段太长的只取前 400 字用于定位）；同时保持点击转录引用的定位行为不变。
  en: Clicking a note (摘要) citation in Ask now opens that session's note tab with the cited paragraphs highlighted (only the first 400 characters of the excerpt are carried for locating it). Transcript citations keep their existing seek behaviour.
- cafc204: zh: 转写页不再用一张卡片单独显示「供应商 / 模型 · 检测语言」，改成转写工具栏右侧的一行小字（语言显示为「英语」这样的名称，悬停可看原始代码），把纵向空间还给逐句列表；短转录时每句也不再被拉伸铺满整个面板。窄屏下页签在整词之间换行，不再把「转写」挤成两行。
  en: The transcript tab no longer spends a card on "provider / model · detected language": it is now one muted line at the right of the transcript toolbar (the language reads "English" and the raw code is in the tooltip), so the segments get the vertical space. Short transcripts no longer stretch every row to fill the pane, and on phones the page tabs wrap between whole labels instead of breaking a label across two lines.
- 9b26cac: zh: 转写页把「历史」「搜索」按钮与说话人筛选合并到同一行工具栏，右侧同时显示供应商与检测语言，不再单独占一整行；搜索框只在展开时另起一行。
  en: The transcript tab folds the history and search buttons into the speaker-filter row, with the provider/language line on the right, so two icon buttons no longer claim a row of their own; the search field still opens its own row when used.

## 0.4.8

### Patch Changes

- 2cc2262: zh: 语音会话列表改为「标题 / 创建时间」表格：首页与 /sessions 共用同一行样式，创建时间显示为「2 周前」这样的相对时间（悬停可看精确时间），窄屏下把创建时间折进标题下方的信息行，不再横向滚动。每行新增行内菜单（⋯）：快捷导出、复制到剪贴板、分享、编辑标题、移动到工作区、删除。导出格式补齐 HTML 网页与 JSON 结构化数据（含会话元数据、摘要 Markdown 与逐句转录），详情页的导出面板也能选择 HTML，并新增 JSON 下载入口。
  en: The voice-session list is now a Title / Created at table shared by the home page and /sessions: created times read as "2 weeks ago" (hover shows the exact time) and fold into the row's meta line on narrow screens instead of scrolling sideways. Every row gains a ⋯ menu with quick export, copy to clipboard, share, rename, move to another workspace and delete. Exports gain HTML pages and a structured JSON document (session metadata, note Markdown and per-segment transcript); the detail page's export panel offers HTML too and links the JSON download.

## 0.4.7

### Patch Changes

- 9902597: zh: 会话与工作区的问答回答改为按 Markdown 渲染：模型输出的列表、加粗、表格、代码块都会正常显示，`[n]` 引用标记仍然可以点击（会话内跳转播放位置，工作区打开来源会话），普通链接在新标签页打开。同时放宽了回答提示词，允许使用轻量 Markdown。
  en: Ask AI answers now render as Markdown: bullets, bold, tables and code blocks from the model display properly, `[n]` citation markers stay clickable (seek the player in a session, open the source session in a workspace), and ordinary links open in a new tab. The answer prompt was relaxed to allow light Markdown.

## 0.4.6

### Patch Changes

- 0c227c5: zh: 修复导出的思维导图图片里时间胶囊变成黑底深字、几乎看不清的问题：导出时会把所有主题变量解析成具体颜色（此前只是白名单，漏掉了时间胶囊的背景色）。思维导图工具栏新增「包含时间」开关，可关闭导图上的时间胶囊以及 Markdown / Mermaid / 图片三种导出中的时间标注。
  en: Fix the exported mind-map image drawing time chips as dark text on a black pill: the export now resolves every theme variable to a concrete colour instead of a hand-maintained whitelist that missed the chip background. The mind-map toolbar also gains an "Include times" toggle that hides the chips in the map and drops time anchors from the Markdown, Mermaid and image exports.

## 0.4.5

### Patch Changes

- 94e1ca2: zh: 新增 Google 账号登录：登录页在配置后显示「使用 Google 账号登录」，走 OAuth 2.0 授权码 + PKCE 流程。已验证邮箱与现有账号一致时自动绑定；没有匹配账号时仅在公开注册开启时创建用户与个人工作空间。凭据可通过环境变量 `VN_GOOGLE_CLIENT_ID` / `VN_GOOGLE_CLIENT_SECRET` / `VN_GOOGLE_REDIRECT_URI` 提供，也可在「系统管理 → 用户」页保存（存库时用主密钥加密，覆盖环境变量；清除后回落到环境变量）。页面同时显示需要填入 Google 控制台的重定向 URI。
  en: Google sign-in is available: once configured, the login page offers "Sign in with Google" using the OAuth 2.0 authorization-code + PKCE flow. A verified address that matches an existing User is linked automatically; an unknown address creates a User and Personal Workspace only while public registration is open. Credentials come from `VN_GOOGLE_CLIENT_ID` / `VN_GOOGLE_CLIENT_SECRET` / `VN_GOOGLE_REDIRECT_URI`, or from the System administration → Users page (encrypted at rest with the credential master keys, overriding the environment until cleared). The page also shows the redirect URI to register in the Google console.

## 0.4.4

### Patch Changes

- 10305e3: zh: API 参考入口从侧边栏移到顶栏右上角，改为书本图标；窄屏下压缩顶栏控件，保持一行显示。
  en: Move the API reference entry from the sidebar to a book icon in the top-right header controls, and compact the header controls on narrow screens so the row still fits.
- 514916a: zh: 用户设置新增 API Token：可为脚本或外部程序创建专属凭据，创建时选择只读或完全访问、可选有效期；支持一键轮换（旧密钥立即失效）和撤销，密钥只在创建与轮换时显示一次。调用时使用 `Authorization: Bearer <密钥>`，无需 CSRF 头。
  en: User settings gain personal API tokens: create credentials for scripts and outside clients with read-only or full access and an optional expiry; rotate them to kill the old secret immediately, or revoke them. The secret is shown once, at creation and rotation. Call with `Authorization: Bearer <secret>` and no CSRF header.
- 8f5c4ea: zh: 思维导图的时间锚点不再整段塌成同一个时间（如全是 0:00 或 7:37）。匹配器现在可以跨相邻转录片段匹配标签，并且匹配不到原句的节点会在前后已锚定节点之间按真实录音片段均匀铺开，时间互不相同且递增。
  
  en: Mind-map time anchors no longer collapse onto one timestamp (such as every node at 0:00 or 7:37). Labels now match across adjacent transcript segments, and nodes that match nothing are spread over the real segments between the anchors around them, so their times stay distinct and increasing.
- 1db751a: zh: 处理供应商配置从「设置」移到「系统管理」：设置页现在只包含账号与工作区两类内容，供应商表单改在管理页的「处理供应商」标签里，仍只有系统管理员可见可改；问答页提示缺少嵌入供应商时，管理员会直接跳到该标签，其他成员则看到联系系统管理员的说明。
  en: Processing provider configuration moved from Settings to System administration. Settings now holds only account and workspace content; the provider forms live on the new Providers tab of the administration page and stay System Administrator only. When Ask AI lacks an embedding provider, administrators are linked straight to that tab and everyone else is told to contact one.
- 9b5a016: zh: 「重新生成摘要」按钮移到摘要卡片顶部（标题与正文之上），长摘要不再需要滚到底部才能重新生成；生成中的提示与候选摘要预览也跟随出现在顶部。
  en: The “Regenerate note” button now sits at the top of the note card, above the title and body, so a long note no longer has to be scrolled to its end to regenerate it. The generating state and the candidate preview follow it there.
- 86e3a31: zh: 分享链接现在可以随时再次查看和复制：分享表格里的每条链接都能点「显示链接」展开完整地址并一键复制，默认保持收起（链接很长）。链接令牌以加密形式随分享保存，公开访问时仍只按哈希校验，任何公开响应都不会返回令牌；本次之前创建的分享无法反查链接，可新建一条。
  en: Share links can now be shown and copied again at any time: each row in the share table expands its full address with “Show link” and copies it with one click, collapsed by default because the link is long. The token is stored encrypted with the share while access still validates against its hash, and no public response returns it. Shares created before this change have no recoverable link — create a new one.
- aa6abbc: zh: 会话的「分享」页改为先显示创建按钮，点击后才展开密码、有效期和音频选项；已创建的分享链接改用数据表格展示，列出链接、创建时间、有效期、访问次数、是否包含音频（可直接勾选修改）以及删除按钮。
  en: The session Share tab now shows a create button first and reveals the password, expiry and audio options only when it is pressed. Existing links are listed in a data table with their link, creation time, expiry, view count, an editable audio toggle, and a delete button.

## 0.4.3

### Patch Changes

- 9405d10: zh: 用户可以在「设置 → 账号」自行修改密码：需要验证当前密码，当前设备保持登录，其他设备上的登录会话立即失效。
  en: Users can now change their own password in Settings → Account. The current password is required, this device stays signed in, and sign-in sessions on other devices end immediately.

## 0.4.2

### Patch Changes

- d19b975: zh: 系统管理员现在可以在实例管理页面为用户重置密码：服务端随机生成 20 位密码并只展示一次，立即撤销该用户的所有登录会话；密码不会写入审计日志。
  en: System Administrators can now reset a user's password from System administration. The server generates a random 20-character password, shows it once, revokes every active session for that user, and never writes the secret to the audit log.

## 0.4.1

### Patch Changes

- d318ecf: zh: 修正更新记录在中文界面下显示英文的问题：v0.4.0 的条目补充中英双语描述，更新记录面板按界面语言显示对应文案。
  en: Fix the changelog showing English in the Chinese interface: the v0.4.0 entries now carry zh/en variants, and the panel follows the UI language.

## 0.4.0

### Minor Changes

- dfd2658: zh: 新增 Ask AI：针对单个语音会话和整个工作区提供有依据、带引用的问答。会话详情的「问答」页签只依据该会话的转录稿和摘要回答，引用来源可直接跳转播放器；新增 `/ask` 工作区页面，把全部转录稿和摘要作为知识库，默认使用关键词检索，可在设置中切换为向量检索（新增 Embeddings 供应商能力、基于 pgvector 的索引、懒加载建索引与手动重建）。两个接口均以 SSE 流式返回，回答引用编号来源且不会持久化。Docker Compose 改用 `pgvector/pgvector:pg17` 镜像（同为 PostgreSQL 17 主版本，数据卷兼容）；原版 PostgreSQL 部署仍可迁移并使用关键词模式，向量模式会提示扩展不可用。
  en: Add Ask AI: grounded, cited question answering for a single voice session and the whole workspace. The session Ask AI tab answers from that session's transcript and note, with source chips that seek the player; the new `/ask` workspace page uses every transcript and note as a knowledge base, defaults to keyword retrieval and can switch to vector retrieval in Settings (new Embeddings provider capability, pgvector-backed index, lazy indexing and a rebuild action). Both endpoints stream server-sent events and cite numbered passages; answers are never persisted. Compose now uses the `pgvector/pgvector:pg17` image (same PostgreSQL 17 major), while stock PostgreSQL deployments still migrate and run keyword mode; vector mode reports that the extension is unavailable.

### Patch Changes

- fb84304: zh: 新增右下角悬浮通知：未读服务通知以 shadcn Toast（Radix）叠加显示，最新通知位于最下方，最多同时展示 4 条；每条可单独忽略或打开，未读多于 1 条时提供「全部忽略」。右上角铃铛与右下角 Dock 共享同一通知状态，任意一侧的操作会同步到另一侧，并只保留一个 30 秒轮询。
  en: Add a bottom-right floating notification dock using shadcn Toast (Radix): unread server notifications stack with the newest at the bottom, each can be dismissed or opened, and a "dismiss all" control appears when several are unread. The dock and the top-right bell now share one notification store, so either surface keeps the other in sync.
- 680c708: zh: 展开的浏览器录音卡在点击其他区域或按 Escape 时自动收起，录音卡内的弹出层/下拉选择不会误触发收起；首页与会话页的上传区域增加悬停时的边框、背景和轻微上浮动效（未配置供应商时禁用），并遵循系统减少动效设置。
  en: Collapse the expanded browser-recorder card when clicking outside it or pressing Escape (popover interactions stay inside), and give the compact upload dropzone a hover border/background effect; disabled while uploads are unavailable and respecting reduced motion.

## 0.3.4

### Patch Changes

- fc8d636: zh: 思维导图生成指引强化：要求覆盖讨论的全部主题（3–6 个二级节点），三级节点必须落到具体决策、数字、日期、负责人与阻塞项，实质会议至少 12 个叶子节点，且禁止编造转写中不存在的内容。
  en: Stronger mind-map generation guidance: cover every major theme (3-6 level-2 nodes), ground level-3 nodes in concrete decisions, numbers, dates, owners and blockers from the transcript, aim for at least 12 leaf nodes on substantive meetings, and never invent content.
- 07c34f3: zh: 分享页转录稿与播放联动：正在播放的片段自动高亮并跟随滚动，点击时间戳可跳转播放；未开放音频的分享保持纯文本展示。
  en: The public share transcript now follows playback: the playing segment highlights and scrolls into view, and clicking a timestamp seeks and plays from there. Shares without audio stay plain text.

## 0.3.3

### Patch Changes

- 8f760e2: zh: 分享管理补全：详情页分享页签修复重复的有效期选框，已创建的链接可随时修改“允许访问原始录音”（新 PATCH `/api/shares/:id`，撤销后不可改）；首页分享 Popover 精简为只创建（管理移到详情页）；首页会话行菜单新增“移动到工作区”，可在最近列表直接把会话移入其他工作区。
  en: Share management round-up: the detail share tab fixes a duplicated expiry input and lets you edit the audio opt-in of existing links anytime (new PATCH `/api/shares/:id`; revoked links are not editable); the home share popover is create-only (management lives in the detail tab); the home row menu gains "Move to workspace" to move sessions right from the recent list.
- ca8d0b2: zh: 分享页播放器移到“摘要 / 转录稿”页签切换条上方并与导航一起吸顶：任何页签下播放器都固定可见，切换页签不中断播放。
  en: On the public share page the player moves above the note/transcript tab strip and sticks with it, so the player stays visible on every tab and switching tabs never interrupts playback.

## 0.3.2

### Patch Changes

- 04800e6: zh: 分享页的原始录音播放改用与应用内转写页相同的播放器（播放/暂停、±10 秒、时钟、倍速、可拖动波形），不再使用浏览器原生控件；播放进度在页签切换时保持，公开分享数据新增录音时长字段。
  en: The public share page now plays the recording with the same player as the in-app transcript page (play/pause, ±10s, clock, speed, draggable waveform) instead of the browser-native controls; playback survives tab switches and the public payload now includes the recording duration.

## 0.3.1

### Patch Changes

- 5e36be0: zh: 更新记录条目支持 `zh:` / `en:` 双语标注，侧栏面板按界面语言显示对应文案；未标注的条目在两种语言下都显示。
  en: Changelog entries can be tagged with `zh:` / `en:` markers; the sidebar panel shows the text matching the UI language, and untagged entries are shown in both.

## 0.3.0

### Minor Changes

- 1d3f4a1: zh: 分享支持按需开放原始录音访问：创建分享时可勾选“允许访问原始录音”（默认关闭），分享页在转录稿页签顶部提供音频播放器（支持拖动进度），受同一链接 Token 与密码保护；未勾选时分享行为与之前完全一致。
  en: Sharing can now grant access to the original recording: opt in with a checkbox when creating a share (off by default); the share page gets a seekable audio player at the top of the transcript tab, protected by the same link token and password. Without opting in, shares behave exactly as before.

## 0.2.1

### Patch Changes

- 20d2c6a: zh: 公共分享页（转写分享链接）交互优化：摘要与转录稿改为页签原地切换（默认显示摘要，不再使用 `#` 锚点跳转）；摘要正文不再提前限宽换行，占满阅读容器宽度。
  en: The public share page now switches between note and transcript with in-place tabs (note first, no more `#` anchor jumps), and the note text uses the full container width instead of wrapping early.
- 4f8afc9: zh: 公共分享页（转写分享链接）阅读容器从 960px 放宽到 1280px，宽屏下减少两侧留白，版式保持单栏不变。
  en: The public share page reading container widens from 960px to 1280px to reduce empty margins on wide screens; the single-column layout is unchanged.
- 57d70b0: zh: 首页“最近的语音会话”中的分享按钮改为就地弹出 shadcn Popover 显示分享设置（密码 / 有效期 / 创建链接 / 撤销），不再跳转到会话详情的“分享摘要与转录稿”页签；会话详情页签保持不变。
  en: The share button in the home recent-sessions list now opens share settings (password / expiry / create link / revoke) in an in-place shadcn Popover instead of navigating to the session detail share tab; the detail-page tab is unchanged.

## 0.2.0

### Minor Changes

- c332235: zh: 为转录稿、摘要和思维导图保留版本历史：每次写入这些产物（转写、生成、手动编辑、采纳预览或恢复）都会留下一份不可变快照（每类最多保留 20 份），各面板的「历史」按钮可查看并恢复早期版本；恢复本身也是一次写入，会生成新版本，同样可以撤回。迁移说明：`artifact_versions` 为新表、不做回填——历史从升级后的首次写入开始；既有的转录稿、摘要和思维导图不受影响。
  en: Keep a version history for the transcript, note and mind map. Every write of one of those artifacts — transcription, generation, a manual edit, an accepted preview, or a restore — leaves an immutable snapshot behind (newest 20 per artifact), and each panel's **History** button lets you read an earlier version and restore it. Restoring is itself recorded as a new version, so it can be undone the same way. Migration: `artifact_versions` is a new table with no backfill — history starts at the first write after upgrading. Existing transcripts, notes and mind maps are untouched.

### Patch Changes

- 7df300f: zh: 在 `/docs` 提供 API 参考（Scalar 渲染）：OpenAPI 3.1 文档由 API 自身的路由表生成，仅登录用户可访问 `/api/openapi.json`，因此始终与实例能力一致；API 测试会校验每条路由都有描述。无新增配置。
  en: Add an API reference at `/docs`, rendered by Scalar. The OpenAPI 3.1 document is generated from the API's own route table and served to signed-in users at `/api/openapi.json`, so it always matches what this instance can do; the API tests fail when a route ships without a description. No new configuration.

## 0.1.3

### Patch Changes

- c850457: zh: 系统管理页改用 shadcn 页签分组（用户、审计日志、系统状态），不再把所有管理面板堆在一页；当前页签写入 `?tab=`，只读取并渲染当前页签的数据。
  en: Group the system administration page into shadcn tabs — users, audit log and system status — so the page no longer stacks every admin panel at once. The active tab lives in `?tab=` and only that tab's data is read and rendered.
- bdb354c: zh: 用真正的产品标识替换占位的「VN」字样——波形化为笔记线条的图形，用于侧栏、登录页、公开分享页徽标和 favicon；母版文件是 `apps/web/public/logo.svg`。
  en: Replace the placeholder "VN" lettering with a real product mark — a waveform resolving into note lines — as the sidebar, sign-in and public-share badge and as the favicon. The master artwork is `apps/web/public/logo.svg`.

## 0.1.2

### Patch Changes

- zh: 侧栏底部显示产品版本号，点击打开更新记录；每个版本条目都标注发布它的 commit（同时显示当前构建的 hash）。数据用 `pnpm release:info` 重新生成——它会在 `pnpm changeset:version` 后自动运行。
  en: The sidebar footer now shows the product version; clicking it opens the changelog, and every release entry names the commit that shipped it (the running build's hash is shown too). Regenerate the data with `pnpm release:info` — it runs automatically after `pnpm changeset:version`.

## 0.1.1

### Patch Changes

- zh: 媒体存储卷在升级间移动时录音仍可播放：读取会回退到 `VN_MEDIA_LEGACY_ROOTS`；新增 `media:repair` 命令比对数据库与磁盘并重新挂接错位文件；播放器对缺失录音给出明确提示而非裸 404。迁移说明：受卷移动影响的环境先设置 `VN_MEDIA_LEGACY_ROOTS=/old/media`（逗号分隔）立即恢复播放，再运行 `pnpm --filter @voicenotes/api media:repair --search /old/media --fix` 把文件移回 `MEDIA_ROOT`。
  en: Recordings stay playable when the media volume moves between releases: reads fall back to `VN_MEDIA_LEGACY_ROOTS`, a new `media:repair` command scans the database against the disk and re-links misplaced files, and the player reports a missing recording instead of a bare 404. Migration: for an environment affected by a moved volume, set `VN_MEDIA_LEGACY_ROOTS=/old/media` (comma separated) to restore playback immediately, then run `pnpm --filter @voicenotes/api media:repair --search /old/media --fix` to move the files back into `MEDIA_ROOT`.
- zh: 修复团队工作空间中录音的播放与下载：无法携带请求头的场景（音频流、原生导出下载）现在通过 `vn_ws` cookie 解析工作空间；此前会回退到个人工作空间并报「Recording not found」。无需配置变更。
  en: Fix playback and downloads of recordings that live in a Team Workspace. Requests that cannot carry a header — the audio stream, native export downloads — now resolve the workspace from the `vn_ws` cookie; previously they fell back to the Personal Workspace and answered "Recording not found." No configuration change is needed.
- zh: 界面焕新：原生下拉框换成 shadcn combobox，设置按页签分组，会话侧栏支持后台上传并显示原位进度行，标签可从标签片上删除，说话人重命名移到过滤器上（双击，带工具提示），转录搜索默认折叠，思维导图新增整页与全屏模式，手机端布局不再横向滚动。
  en: UI refresh: native dropdowns became shadcn comboboxes, settings are grouped into tabs, the sessions sidebar uploads in the background with an in-place progress row, tags can be deleted from their chips, speaker renaming moved onto the speaker filters (double-click, with a tooltip), transcript search is collapsed by default, the mind map gained full-page and fullscreen modes, and phone layouts no longer scroll sideways.
