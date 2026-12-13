# voicenotes

## 0.5.2

### Patch Changes

- db1d18e: zh: 转录更抗故障：主转录供应商连续失败时会自动重试，仍不成功则改用设置里新增的「转录备用供应商」，并在转录记录里写明实际使用的供应商。AssemblyAI 现在也可以作为主供应商或备用供应商选用。
    en: Transcription is more resilient: a failing primary provider is retried automatically, and when it keeps failing processing switches to the new Transcription fallback configured in the processing-provider settings — the transcript records the provider that actually ran. AssemblyAI is now selectable as either the primary or the fallback provider.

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

- 4880ee5: zh: 新增「图片总结」：生成摘要时同时得到一张海报式的总结卡片，在会话阅读栏的独立页签里竖版显示，可保存为图片、重新生成，并和摘要、思维导图一样保留历史版本。
  en: New image summary: generating a note now also produces a poster-style summary card, shown portrait in its own tab in the reading pane, saveable as an image, regenerable, and kept in version history like the note and the mind map.

### Patch Changes

- 93764f1: zh: 问答支持导出对话（Markdown / 纯文本 / PDF / Word / HTML），按问答编号排布并附上每条回答的来源；问答对话在跳转引用或刷新页面后也不会丢失，提问、回答和未发出的草稿都还在。
  en: Ask conversations can be exported (Markdown, plain text, PDF, Word or HTML), numbered question by question and listing each answer's sources; and a conversation survives jumping through a citation or reloading the page — the questions, the answers and the unsent draft are all still there.
- 74eac05: zh: 问答引用更好用：正文里的引用与下方来源列表一致（只列真正引用到的段落，其余仍可展开查看），文本与录音分成两个动作——点引用看内容，点时间听那一段，样式也统一了。
  en: Ask citations work better: the sources list matches what the answer actually cites (the rest stays behind a "show more" toggle), text and recording are separate actions — open the citation for the text, click its time to hear that moment — and every marker looks the same.
- 141ee75: zh: 「图片总结」改为报刊风并固定内容结构：主题、大纲、金句（转写原话）、要点和行动项；四款版式各有配色，每次重新生成都会换一种版式与配色，同一场会话不会每次都长一个样。
  en: The image summary is now an editorial print with a fixed structure — topic, outline, golden lines quoted from the transcript, one-line points and follow-ups — and four layouts with their own colourways; regenerating rotates the layout and palette, so the same session never comes back looking identical.
- 2eac28a: zh: 供应商调用的等待上限现在真的生效：摘要、转录和问答不会再无限期卡住，问答只有真正收到内容才算有进展，只发保活信号的连接会被中断。各项上限可用环境变量调整。
  en: Provider timeouts now actually apply: summary, transcription and Ask no longer hang indefinitely, a streamed answer only counts as making progress when real text arrives, and keep-alive-only connections are dropped. Every budget is configurable through environment variables.
- 02c3679: zh: 修会话侧栏出现横向滚动条的问题，过长标题改为省略号，创建时间并入标题下方的信息行。
  en: Fix the horizontal scrollbar in the sessions sidebar: long titles ellipsize and the created time folds into the meta line under the title.

## 0.4.9

### Patch Changes

- e62df74: zh: 问答页的空状态与输入区排布更顺：内容整块居中，输入框随问题变高、发送后缩回一行；点转录类来源会跳到对应录音时刻，工作区问答则打开那条会话的转写并直接定位到那一刻。
  en: The Ask page's empty state and composer sit better: the block is centred, the field grows with the question and shrinks after sending; clicking a transcript source seeks to that moment, and from a workspace question it opens the session's transcript already at that point.
- f6efe7b: zh: 点「摘要」类引用会打开该会话的摘要页，并高亮被引用的段落。
  en: Clicking a note citation opens that session's note with the cited paragraphs highlighted.
- cafc204: zh: 转写页腾出更多纵向空间：供应商与检测语言收成工具栏右侧一行小字，历史与搜索按钮并入筛选行，短转录不再被拉伸铺满，窄屏页签按整词换行。
  en: The transcript tab gives its space back to the segments: provider and detected language shrink to one muted line in the toolbar, history and search join the filter row, short transcripts no longer stretch to fill the pane, and page tabs wrap between whole labels.

## 0.4.8

### Patch Changes

- 2cc2262: zh: 语音会话列表改为统一的「标题 / 创建时间」表格，创建时间显示为相对时间、窄屏折进信息行而不再横向滚动；每行新增快捷菜单（导出、复制到剪贴板、分享、改名、移动到工作区、删除），导出也补齐了 HTML 网页与 JSON 数据两种格式。
  en: The session list is now one Title / Created-at table shared by home and the sessions page, with relative times that fold into the meta line on narrow screens instead of scrolling sideways; each row gains a menu for export, copy, share, rename, move to another workspace and delete, and exports gain HTML pages and structured JSON.

## 0.4.7

### Patch Changes

- 9902597: zh: 问答回答按 Markdown 渲染，模型给出的列表、加粗、表格和代码块都能正常显示；引用标记仍可点击，普通链接在新标签页打开。
  en: Ask answers render as Markdown, so lists, bold, tables and code blocks display properly; citation markers stay clickable and ordinary links open in a new tab.

## 0.4.6

### Patch Changes

- 0c227c5: zh: 修导出的思维导图图片里时间标签几乎看不清的问题；思维导图工具栏新增「包含时间」开关，可关闭导图与三种导出里的时间标注。
  en: Fix the time labels in an exported mind-map image being almost unreadable, and add an "Include times" toggle to the mind-map toolbar that hides them in the map and in all three exports.

## 0.4.5

### Patch Changes

- 94e1ca2: zh: 新增 Google 账号登录：已验证的邮箱与现有账号一致时自动绑定，未注册的地址只在公开注册开启时创建账号；凭据可以在「系统管理 → 用户」保存，也可以用环境变量提供。
  en: Google sign-in is available: a verified address that matches an existing account is linked automatically, and an unknown one creates an account only while public registration is open. Credentials can be saved in System administration → Users or supplied through environment variables.

## 0.4.4

### Patch Changes

- 514916a: zh: 用户设置新增个人 API Token：可以为脚本或外部程序创建只读或完全访问的凭据，可选有效期，支持一键轮换（旧密钥立即失效）和撤销，密钥只在创建与轮换时显示一次。
  en: User settings gain personal API tokens: create read-only or full-access credentials for scripts and outside clients with an optional expiry, rotate one to kill the old secret immediately, or revoke it. The secret is shown once, at creation and rotation.
- 86e3a31: zh: 分享链接可以随时再次查看与复制：每条链接都能展开完整地址并一键复制；已创建的分享可以在表格里直接修改是否允许访问原始录音，或删除。
  en: Share links can be shown and copied again at any time, every row expands its full address with one-click copy, and existing shares can be edited in the table to allow or stop access to the original recording, or deleted.
- 8f5c4ea: zh: 思维导图的时间标注不再整段挤在同一个时刻，匹配不到原句的节点也会按真实录音时间均匀铺开，时间互不相同且递增。
  en: Mind-map time labels no longer collapse onto one timestamp: nodes that match no sentence are spread over the real recording time between their neighbours, so their times stay distinct and increasing.
- 1db751a: zh: 界面整理：供应商配置从「设置」移到「系统管理」，「设置」只保留账号与工作区；「重新生成摘要」移到摘要卡片顶部；API 参考入口移到顶栏。
  en: Housekeeping in the interface: provider configuration moved from Settings to System administration, Settings keeps only account and workspace, "Regenerate note" moved to the top of the note card, and the API reference moved to the header.

## 0.4.3

### Patch Changes

- 9405d10: zh: 用户可以在「设置 → 账号」自行修改密码：需要验证当前密码，本设备保持登录，其他设备的登录立即失效。
  en: Users can change their own password in Settings → Account; the current password is required, this device stays signed in, and other devices are signed out immediately.

## 0.4.2

### Patch Changes

- d19b975: zh: 系统管理员可以在管理页为用户重置密码：随机密码只展示一次，该用户的所有登录立即失效，密码不会写进审计日志。
  en: System administrators can reset a user's password from the administration page; the random password is shown once, every session for that user ends immediately, and the secret never reaches the audit log.

## 0.4.1

### Patch Changes

- d318ecf: zh: 修更新记录在中文界面里显示英文的问题，条目按界面语言显示对应文案。
  en: Fix the changelog showing English in the Chinese interface; entries now follow the interface language.

## 0.4.0

### Minor Changes

- dfd2658: zh: 新增 Ask AI：针对单个语音会话和整个工作区提供有依据、带引用的问答，回答流式返回且不保存。工作区问答默认用关键词检索，可在设置里切换为向量检索。部署说明：Compose 换成自带向量扩展的 PostgreSQL 17 镜像，数据卷兼容；不切换时仍可用关键词检索。
  en: Add Ask AI: grounded, cited question answering over a single session or the whole workspace, streamed as it is written and never stored. Workspace questions use keyword retrieval by default and can switch to vector retrieval in Settings. Deployment note: Compose now uses a PostgreSQL 17 image with the vector extension bundled, and the data volume is compatible; keyword mode keeps working without it.

### Patch Changes

- fb84304: zh: 新增右下角悬浮通知，与右上角铃铛联动：每条可单独忽略或打开，未读多于一条时可以全部忽略。
  en: A bottom-right notification dock now mirrors the bell in the header: each notice can be dismissed or opened, and a "dismiss all" control appears when several are unread.
- 680c708: zh: 展开的浏览器录音卡在点击其他区域或按 Esc 时自动收起；首页与会话页的上传区增加悬停反馈，并遵循系统的减少动效设置。
  en: The expanded browser recorder collapses when you click outside it or press Escape, and the upload dropzone gains a hover effect that respects reduced-motion settings.

## 0.3.4

### Patch Changes

- fc8d636: zh: 思维导图覆盖更完整：要求覆盖讨论的全部主题，具体决策、数字、日期、负责人与阻塞项，不编造转写里没有的内容。
  en: Mind maps cover the discussion more completely: every major theme plus the concrete decisions, numbers, dates, owners and blockers the transcript states, and nothing it does not.
- 07c34f3: zh: 公开分享页的转写稿会跟随播放高亮当前片段并自动滚动，点时间戳即从那里播放；未开放录音的分享保持纯文本。
  en: The public share transcript follows playback — the playing segment highlights and scrolls into view, and clicking a timestamp plays from there; shares without audio stay plain text.

## 0.3.3

### Patch Changes

- 8f760e2: zh: 分享管理补齐：已创建的链接可以随时修改「是否允许访问原始录音」，首页的分享按钮改为只负责创建，首页会话行菜单新增「移动到工作区」。
  en: Share management is rounded out: an existing link's audio access can be changed at any time, the home share button only creates, and the home session menu can move a session to another workspace.
- ca8d0b2: zh: 公开分享页的播放器固定在「摘要 / 转录稿」切换条上方，任何页签下都可见，切换页签不会中断播放。
  en: On the public share page the player sits above the note/transcript tabs, stays visible on every tab, and switching tabs never interrupts playback.

## 0.3.2

### Patch Changes

- 04800e6: zh: 公开分享页的录音改用与应用内转写页相同的播放器（播放/暂停、±10 秒、倍速、可拖动波形），切换页签时播放进度保持；公开数据补充了录音时长。
  en: The public share page plays the recording with the same player as the in-app transcript (play/pause, ±10s, speed, draggable waveform), playback survives tab switches, and the public payload now carries the recording duration.

## 0.3.1

### Patch Changes

- 5e36be0: zh: 更新记录支持中英双语，按界面语言显示对应文案。
  en: Changelog entries can be written in both Chinese and English, and the panel shows the variant matching the interface language.

## 0.3.0

### Minor Changes

- 1d3f4a1: zh: 分享可以选择开放原始录音（默认关闭）：勾选后分享页在转写稿上方提供可拖动的播放器，仍受同一链接与密码保护；不勾选时分享行为与之前完全一致。
  en: Sharing can grant access to the original recording (off by default): with the checkbox on, the share page offers a seekable player above the transcript, still protected by the same link and password. Without it, shares behave exactly as before.

## 0.2.1

### Patch Changes

- 20d2c6a: zh: 公开分享页阅读更舒服：摘要与转写改为页签原地切换（默认显示摘要），正文占满阅读宽度，宽屏下两侧留白更少。
  en: The public share page reads better: note and transcript switch in place with tabs (note first), the text uses the full width of the reading column, and wide screens get less empty margin.
- 57d70b0: zh: 首页「最近的语音会话」里的分享按钮改为就地弹出分享设置（密码 / 有效期 / 创建链接 / 撤销），不再跳转到详情页的分享页签。
  en: The share button in the home session list now opens share settings in place (password, expiry, create, revoke) instead of navigating to the detail page's share tab.

## 0.2.0

### Minor Changes

- c332235: zh: 转录稿、摘要与思维导图保留版本历史：每次写入都会留下快照（每类最多 20 份），各面板的「历史」可以查看并恢复早期版本，恢复本身也记为一次新的写入、可以再撤回。升级后的首次写入才开始记录，已有内容不受影响。
  en: The transcript, note and mind map keep a version history: every write leaves an immutable snapshot (newest 20 per artifact), each panel's History lets you read an earlier version and restore it, and a restore is itself a new version that can be undone the same way. History starts at the first write after upgrading; existing content is untouched.

### Patch Changes

- 7df300f: zh: 新增 API 参考页面，登录后可以查看本实例实际支持的接口，并附带可直接调用的示例。
  en: An API reference page is now available to signed-in users, describing the endpoints this instance actually supports, with examples that can be called directly.

## 0.1.3

### Patch Changes

- c850457: zh: 系统管理页改为按页签分组（用户、审计日志、系统状态），不再把所有管理面板堆在一页，切到哪个页签才加载哪一页。
  en: The system administration page is grouped into tabs (users, audit log, system status) instead of stacking every panel at once, and only the active tab's data is loaded.
- bdb354c: zh: 用真正的产品标识替换占位的「VN」字样：波形化为笔记线条的图形，出现在侧栏、登录页、公开分享页和站点图标上。
  en: The placeholder "VN" lettering is replaced by a real product mark — a waveform resolving into note lines — in the sidebar, on the sign-in and public share pages, and as the site icon.

## 0.1.2

### Patch Changes

- zh: 侧栏底部显示产品版本号，点开可以查看更新记录，每个版本都标注发布它的提交。
  en: The sidebar footer shows the product version; clicking it opens the changelog, where every release names the commit that shipped it.

## 0.1.1

### Patch Changes

- zh: 媒体存储卷在升级之间移动后录音仍可播放：可以先设置 `VN_MEDIA_LEGACY_ROOTS` 指向旧目录立即恢复播放，再用 `media:repair` 命令把文件移回当前目录；播放器对缺失的录音给出明确提示，而不是一个裸的 404。
  en: Recordings stay playable when the media volume moves between releases: point `VN_MEDIA_LEGACY_ROOTS` at the old directory to restore playback immediately, then run the `media:repair` command to move the files back. A missing recording now gets a clear message instead of a bare 404.
- zh: 修复团队工作空间中录音无法播放和下载的问题；无需修改配置。
  en: Fix playback and downloads of recordings in a Team Workspace. No configuration change is needed.
- zh: 界面焕新：设置按页签分组，会话侧栏支持后台上传并显示进度，标签可以直接从标签片上删除，说话人重命名移到筛选器上，转录搜索默认折叠，思维导图支持整页与全屏，手机端不再横向滚动。
  en: Interface refresh: settings are grouped into tabs, the sessions sidebar uploads in the background with a progress row, tags can be deleted from their chips, speaker renaming moved onto the speaker filters, transcript search is collapsed by default, the mind map gained full-page and fullscreen modes, and phone layouts no longer scroll sideways.
