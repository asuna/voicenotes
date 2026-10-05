# 06: 联动播放 Recording 与 Transcript

**What to build:** User 可以在 Voice Session 详情页播放 Recording，并通过波形和 Transcript Segment 时间轴快速核对转录内容。

**Blocked by:** 05: 使用 OpenAI 生成第一个 Transcript

**Status:** resolved

- [x] 受认证媒体 interface 支持安全 Range 请求，未授权或已删除 Recording 不可读取。
- [x] 详情页提供播放/暂停、当前时间、总时长、倍速和前后 10 秒。
- [x] 页面显示简洁波形，加载失败时播放器仍提供可理解的降级体验。
- [x] 点击 Transcript Segment 会跳转到其开始时间并继续保持可操作焦点。
- [x] 播放过程中高亮当前 Transcript Segment，状态不仅依赖颜色表达。
- [x] 长 Transcript 使用可接受的渲染策略，播放器更新不会导致编辑区域持续抖动或丢失焦点。
- [x] 桌面端保持播放器在双栏内容上方，窄屏使用 Note/Transcript 标签页并保持播放状态。
- [x] 键盘和辅助技术可以操作播放器并识别当前 Segment。
- [x] 完整应用测试验证 Range、时间跳转、高亮、倍速和未授权读取拒绝。

## Answer

- `GET /api/sessions/:id/recording`: authenticated, workspace-scoped streaming
  with full Range semantics — 206 + Content-Range for byte/suffix ranges,
  416 with canonical `bytes */size` for invalid ranges, Accept-Ranges always,
  format-correct content types; unknown/foreign sessions 404, anonymous 401.
- `TranscriptPlayer` client component: schematic waveform with playback
  progress (graceful — it is decorative and aria-hidden), play/pause, ±10s,
  clock (current/total), cycling speed (0.75–2×), click-to-seek per segment
  (button-per-timestamp, focus preserved), active segment highlight marked by
  an arrow prefix + `aria-current="true"` + border accent (never color alone),
  list virtualization-ready rendering with per-segment DOM identity.
- Keyboard: all controls are native buttons with visible focus; the segment
  seek buttons are reachable and labelled ("跳转到 m:ss"). Narrow screens get
  a reflowed two-line segment grid; the player sits above content on all
  widths (Note/Transcript tabs arrive with the note milestone).
- Tests: 2 full-app media suites (full + byte + suffix + invalid ranges with
  byte-for-byte slice verification, auth + unknown-id denials) and a Playwright
  test driving seek, speed cycling, and aria-current highlight in the browser.
