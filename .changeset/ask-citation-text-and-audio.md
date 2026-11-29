---
'voicenotes': patch
---

zh: 问答引用把「文本」和「录音」拆成两个动作：正文里的 [n] 只跳文本（摘要段落高亮 / 转写定位），下方每条来源旁多一个 ▶ 时间 chip 专门听录音。摘要类引用原本没有时间可跳，现在服务端会把摘要片段与转写逐段比对（与思维导图同一套逐字/近似匹配，阈值更严，不插值），能在录音里定位到的摘要片段就带上时间，`▶ 12:05` 点一下即定位播放。
en: Ask citations now separate the text from the recording: an inline `[n]` opens the text it came from (the note excerpt, or the transcript at that moment), and each listed source gains a `▶ 12:05` chip that plays that passage. Note passages had no timing at all, so the server now matches them against the transcript segments with the mind map's tiered matcher at a stricter bar and without interpolation — a passage it can anchor carries the moment, and the audio chip seeks the player to it.
