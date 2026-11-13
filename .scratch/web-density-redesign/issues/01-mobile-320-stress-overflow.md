# 320px 压力数据下阅读区控件溢出(ui-responsive:153 边缘性失败)

Status: needs-triage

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
