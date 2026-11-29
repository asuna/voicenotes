---
'voicenotes': patch
---

zh: 修问答页面的引用样式不统一：转录引用（跳转按钮）此前带着浏览器默认按钮外观，在同一句话里和笔记引用（链接）、无效引用（纯文本）长得不一样。现在三种引用共用 `.ask-citation`（强调色小字、悬停下划线、按钮重置默认外观）。顺带修了代码里的 `[8]` 会被误当引用、渲染成转义后的 Markdown 链接文本的问题。
en: Ask answers now render every inline citation the same way. Transcript citations are seek buttons, note citations are links and unknown markers are plain text, but only the button kept the browser's default chrome, so markers in one sentence looked different; all three now share `.ask-citation` (small accent text, underline on hover, button chrome reset). A `[8]` inside inline code is no longer mistaken for a citation and rendered as raw escaped Markdown link text.
