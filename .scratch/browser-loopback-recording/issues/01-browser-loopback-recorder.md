# 01: Browser loopback recorder on the home page

**What to build:** 首页新增"内录系统声音"卡片:通过 `getDisplayMedia` 捕获系统/标签页音频,`MediaRecorder` 边录边传到现有可恢复上传会话,停止后 complete 并跳转语音会话详情。支持暂停/恢复/丢弃,浏览器"停止共享"等同停止;不支持的环境给出可见提示。

**Blocked by:** none

**Status:** resolved

- [x] `lib/loopback-capture.ts`:capture 请求(video 轨立即丢弃)、mime 选择、错误分类(unsupported / denied / no-audio)。
- [x] `lib/loopback-upload.ts`:串行顺序分块泵(严格按 offset PUT),3 次重试退避,确认后释放内存;open/complete/cancel。
- [x] `LoopbackRecorder.tsx`:状态机 idle→requesting→recording/paused→finishing→done/error;计时与已上传字节;beforeunload 守卫;转录语言选项。
- [x] 首页渲染 + 中英文案 + 样式;`stop` 图标。
- [x] `tsc --noEmit` 与 `next build` 通过。

## Answer

- Web: `apps/web/src/lib/loopback-capture.ts`(getDisplayMedia → 仅保留音频轨,echoCancellation/noiseSuppression/autoGainControl 全关)、`apps/web/src/lib/loopback-upload.ts`(顺序分块泵,offset 恒等于服务端确认字节;重发同一 offset 幂等,chunk 确认后立即释放)、`apps/web/src/components/LoopbackRecorder.tsx`(5s timeslice,暂停/恢复、丢弃走 confirm,浏览器"停止共享"触发 track `ended` → 完成流程)。
- API 偏差:原 spec 假设零 API 改动,实测不成立 —— Chrome MediaRecorder 的 WebM 无容器 Duration,ffprobe 全部报 N/A,`probeMedia` 原样判 `media_corrupt` 导致 complete 失败。修复:`probeMedia` 依次回退 format duration → stream duration → `-c copy` 重封装到一次性 Matroska 文件量取真实时长(无转码、显式 timeout),仍不可得才判 corrupt。真实 Chrome 录音固件:`apps/api/test/fixtures/loopback-live-recording.webm`;单测 `apps/api/test/media-probe.test.ts`。
- e2e(`e2e/src/loopback-recording.spec.ts`):headless Chromium 用 AudioContext 振荡器伪造 loopback 源(init script 替换 `getDisplayMedia`,需 `--autoplay-policy=no-user-gesture-required` 且显式 `context.resume()`,否则无帧、MediaRecorder 零输出);"停止共享"无音频/无 getDisplayMedia 两条错误路径各有断言。
- 套件级教训:全 suite 约 19 次表单登录,贴着 `login` 限流(20/5min/IP)上限;本 spec 在 `beforeAll` 登录一次,`beforeEach` 用 `addCookies` 注入(不能用 storageState fixture —— 它在 beforeAll 之前就会因文件不存在而校验失败)。另:新组件不得与 UploadForm 重复渲染同一文案(如"将使用: …"),否则既有测试的 `getByText` 严格模式会命中两个元素而失败。
- 验证:`pnpm -r typecheck`、`pnpm -r build`、`apps/api` 全量 vitest 28 文件 127 用例、e2e 全量 33 用例(1.7min)全部通过。
