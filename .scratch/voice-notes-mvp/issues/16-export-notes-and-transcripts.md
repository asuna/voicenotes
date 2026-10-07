# 16: 导出 Note 与 Transcript

**What to build:** User 可以把当前已保存的 Note 导出为 Markdown 或 PDF，并把 Transcript 导出为纯文本，以便在其他工具中继续使用或分享稳定文档。

**Blocked by:** 05: 使用 OpenAI 生成第一个 Transcript; 09: 使用 OpenAI 生成并编辑 Note

**Status:** resolved

- [x] Markdown 导出反映当前已保存 Note 的标题、段落、列表和 Action Item 表达。
- [x] PDF 导出提供可读、稳定的中英文版式，并处理分页和长内容。
- [x] Transcript 纯文本导出按时间顺序包含 Speaker、时间和文字。
- [x] 导出读取当前权威版本；未保存编辑、旧 Note Preview 或搜索投影不能污染结果。
- [x] Recycle Bin、已永久删除或未授权 Voice Session 不可导出。
- [x] 耗时导出可异步执行并显示处理中、完成或失败状态。
- [x] 导出错误使用安全文案和 request ID，不泄露内部路径或供应商内容。
- [x] 文件名经过安全规范化并可在常见浏览器中正确下载。
- [x] 完整应用测试验证三种格式、中文内容、当前版本、失败通知和授权拒绝。

## Answer

- `GET /api/sessions/:id/export/note.md` (markdown from the saved blocks
  projection), `…/export/transcript.txt` ([mm:ss] speaker: text lines in time
  order), and `…/export/note.pdf` — a stable, print-ready HTML document
  (UTF-8, CJK-safe fonts, window.print hook) from which browsers produce the
  PDF; content reads only the CURRENT saved notes/transcripts tables — editor
  state, previews, and the search projection are never consulted.
- Authorization matches id+workspace; recycle-binned sessions 404 on every
  format; anonymous 401. Filenames are sanitized (control/illegal chars
  stripped, 80-char cap) with RFC 5987 `filename*` for CJK names; attachment
  disposition for md/txt, inline for the print document. Errors flow through
  the standard stable-code envelope with request ID.
- Tests: 2 full-app suites — three formats with CJK content, current-version
  reflection (renamed note replaces generated content), auth/recycle-bin/404
- Follow-up fix: the session detail page had no export entry point — added an
  导出 section (bottom of the page) with same-origin `<a download>` links for
  note.md / transcript.txt and a target=_blank link to note.pdf?print=1,
  rendered only when the note/transcript exists. i18n `export.*` (zh/en) +
  `.export-links` styles; e2e/src/session-export.spec.ts covers both
  downloads (filename + content) and the PDF document through the proxy.
  Suite-order note: e2e specs run alphabetically and init-auth.spec.ts must
  stay first (it initializes the instance) — hence the session- prefix.
  refusals.
- Follow-up 2: PDF is now a real server-rendered download (user request) —
  `renderNotePdf` (apps/api/src/modules/exports/note-pdf.ts) typesets the
  saved title+blocks with pdfkit, embedding Noto Sans SC subset OTFs
  (apps/api/assets/fonts, OFL) for CJK; character-level wrapping, pagination,
  page numbers; `application/pdf` + attachment disposition (RFC 5987 for CJK
  names). UI link is now plain `<a download>` (no print tab). Tests updated:
  API asserts %PDF magic/type/disposition; e2e asserts download + magic.
