# Web 壳层与页面密度重设计(Tailwind v4 + shadcn/ui)

Status: resolved
Type: task

## 背景

PC 宽屏下现有页面利用率过低:首页「上传卡 + 录音卡 | 最近 6 条」两栏留白多,会话列表是一列链接,会话详情纵向堆叠。原型探索(`prototype/page-density` 分支,提交 54955da/15fe6f1/fa0e467)确认了 A+B 结合方案,用户已拍板"按此方案实施"。

## 方案(已确认)

- **壳层**:可折叠侧边栏(232px ↔ 64px,宽度过渡动画;收起后图标化,带 tooltip),替代现有固定侧边栏。
- **首页 /home**:KPI 行(本月会话/时长/待处理待办/有效分享)+ 采集栏(上传 dropzone + 浏览器录音卡)+ 最近会话全宽数据表(新增说话人头像列)+ 右侧实时栏(进行中 / 待办速览 / 最近分享),≥1280px 双栏,窄屏堆叠。
- **语音会话 /sessions**:双栏 Master-Detail —— 左栏(搜索 / 统计 chips / 全部·进行中·已完成 / 会话卡)+ 右阅读栏 Tabs(转写 / 摘要 / 待办 / 分享)。`/sessions/[id]` 渲染同一工作区并预选会话(未知名 404)。
- **待办不再有独立页面**:`/todos` 307 重定向到 `/sessions`,待办并入阅读栏 Tab。
- **动效**:侧边栏宽度过渡、Tab 下划线滑入、页面切换渐入、卡片悬浮抬升、转录中呼吸点、进度条生长;prefers-reduced-motion 全部关闭。
- **技术**:Tailwind v4(theme + utilities,跳过 preflight 保护未改造页面)+ shadcn/ui 风格手写组件(ds-* 前缀),沿用现有 CSS 变量 token 与 i18n 字典。

## 验收(结果)

- [x] `pnpm --filter @voicenotes/web typecheck` 与 `next build` 通过(api typecheck 亦通过)
- [x] 未改造页面(login/register/init/settings/ops/share)视觉不回归(preflight 未引入;e2e 全过)
- [x] 明暗主题、语言切换、通知中心、登出在新区块中仍可用(e2e init-auth/ui-responsive 覆盖)
- [x] 受影响 e2e 更新并通过:全套 35/35 通过(upload/playback/session-export/recording/ui-responsive/user-management/init-auth/provider-config)
- [x] `/todos` 访问重定向 → `/sessions`;`/sessions/[id]` 深链保持原 URL 形状(工作区内嵌,未知名 404)

## 实现要点

- API 增量:`GET /api/sessions` 增加 speakers/tags 聚合(两条 IN 查询);新增 `GET /api/shares`(工作空间级有效分享列表,含 sessionTitle/expiresAt)。
- Master-Detail 用 RSC + searchParams(`?selected=&tab=&q=`)实现:阅读栏服务端渲染,全部既有客户端组件(TranscriptPlayer/NoteEditor/StageControls/TranscriptSharePanel 等)零改动复用;无 JS 降级走真 GET 表单(保留原 no-JS 契约)。
- 侧边栏移动端(≤767px)是**纯 CSS** 水平顶栏(不依赖 JS,无 JS 也可用);桌面折叠偏好存 localStorage。
- AutoRefresh 复用:转录/摘要进行中时每 2.5s router.refresh()。

## Comments

- 原型三变体与结合稿全程在 `prototype/page-density` 分支存档,main 只收最终方案(见 prototype skill 约定)。
- e2e 适配原则:旧 disclosure(摘要/转写折叠面板)改为互斥 Tabs,断言改为先切 Tab 再断言;URL 解析兼容 /sessions/[id] 与 ?selected= 两种形状。
