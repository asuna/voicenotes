# 320px 压力数据下阅读区控件溢出(ui-responsive:153 边缘性失败)

Status: resolved

## 现象

`e2e/src/ui-responsive.spec.ts:153`(session detail mobile)在 320px 压力段边缘性失败:长字符串数据(75 字符说话人名、48 字符标签 chip)下,`expectNoOverflow` 命中:

- 会话头标签 chip(`ResponsiveTag`×4)
- 转写卡「重命名说话人: …」按钮(75 字符名)
- speaker 筛选 chips、播放器 dock 行、transcript-search input
- 移动菜单(⋯)标签子菜单打开时,menuitemcheckbox 列出工作区全部标签(含其他会话建的标签)同样溢出

## 关键事实

- **HEAD(afc0c38)上同样失败**——git stash 对照实验证实,非合并侧栏(d9cad19 之后的工作树)引入。
- 同一代码有时通过(2026-11-13 22:15 同组合跑过一次全绿),失败与通过之间无代码差异 → 边缘性/时序敏感,expectNoOverflow 的 300ms 重试不够。
- 相关 CSS:`globals.css` L313-315(`.tag-list .btn, .speaker-rename .btn` 已有 `max-width:100%; white-space:normal; overflow-wrap:anywhere`)、L409-412(speaker-filter 已有 min-width:0/wrap)——规则存在但实测仍溢出,疑似某个 flex 祖先缺 `min-width:0` 或测量时机问题,未定位。

## 建议

1. 复现:320×740,上传→转写 tab→重命名说话人为 75 字符→保存→`expectNoOverflow`。
2. 用祖先链 dump(overflowX 逐级)定位未收缩的 flex 容器;重点查 `.ds-card p-5` 内 flex 子项的 `min-width:auto` 默认值。
3. 标签编辑子菜单(`SessionMobileMenu`)的 menuitemcheckbox 需允许换行/截断。
4. 修好后考虑把 `expectNoOverflow` 的重试改为固定两次+动画等待(现已有一次重试)。

## Comments

**2026-11-14 — 定位并修复。** 根因是 `.session-title-row` 缺少 `min-width: 0`：它作为头部 flex 容器的子项，`min-width: auto` 的自动最小尺寸取标题的 min-content，而 320px 下标题 `white-space: nowrap` 的 min-content 就是整串 75 字符标题，于是整行被撑到 725px，`#main-content`（`overflow: hidden`）把它裁掉——页面不出现滚动条，但右侧内容全被切掉，`expectNoOverflow` 命中一路上的按钮。

修复内容：

1. `.session-title-row { min-width: 0 }`（`globals.css`）——标题按 ellipsis 截断，整行回落到 209px。
2. 首页采集行 `<div className="grid ...">` 在没有显式列时使用隐式 `auto` 轨道，尺寸取卡片 max-content（363px > 320px）；改为 `grid-cols-[minmax(0,1fr)]` 直到 lg。
3. 首页「最近的语音会话」表格与 DataTable（用户管理、审计日志）在窄屏改为卡片列表，不再横向滚动。
4. 新增回归：`ui-responsive.spec.ts`「no page scrolls sideways on mobile」断言 390/320 下 `/home`、`/sessions`、`/settings`、`/settings?tab=workspace`、`/ops` 都没有横向滚动容器且 `document.scrollWidth <= clientWidth`；原先 320 压力段用例现在直接通过。
