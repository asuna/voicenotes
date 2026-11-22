---
'voicenotes': patch
---

zh: 修复导出的思维导图图片里时间胶囊变成黑底深字、几乎看不清的问题：导出时会把所有主题变量解析成具体颜色（此前只是白名单，漏掉了时间胶囊的背景色）。思维导图工具栏新增「包含时间」开关，可关闭导图上的时间胶囊以及 Markdown / Mermaid / 图片三种导出中的时间标注。
en: Fix the exported mind-map image drawing time chips as dark text on a black pill: the export now resolves every theme variable to a concrete colour instead of a hand-maintained whitelist that missed the chip background. The mind-map toolbar also gains an "Include times" toggle that hides the chips in the map and drops time anchors from the Markdown, Mermaid and image exports.
