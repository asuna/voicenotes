# 01: Unified recorder card with microphone source

**What to build:** 首页"内录系统声音"卡重构为统一"录音"卡,新增麦克风来源(`getUserMedia`,DSP 开启),与系统环回共享同一相位机与直播上传器;按来源区分文件名前缀与错误提示;能力检测按来源独立(Firefox/移动端可录麦克风)。

**Status:** resolved

- [x] `lib/audio-capture.ts`:合并环回/麦克风捕获,共享 CaptureError;`loopback-upload.ts` → `live-upload.ts`(LiveUploader)。
- [x] `Recorder.tsx`:双动作按钮,激活来源显示,错误映射按来源选择。
- [x] i18n(zh/en)recorder* 键、CSS 类名、首页组件替换。
- [x] e2e 改名 recording.spec.ts,更新选择器,新增麦克风成功路径与权限拒绝路径。
- [x] `tsc --noEmit`、`next build`、e2e 全量通过。

## Answer

- 结构:`apps/web/src/lib/audio-capture.ts`(CaptureError 四类 kind,`isMicSupported`/`isLoopbackSupported` 按来源独立检测)、`apps/web/src/lib/live-upload.ts`(LiveUploader,原 LoopbackUploader 改名)、`apps/web/src/components/Recorder.tsx`(统一卡:录麦克风/录系统声音两动作,共享 5s timeslice 相位机)。
- 麦克风 getUserMedia 开启浏览器 DSP(EC/NS/AGC),与环回(全关)相反;文件名前缀 语音录音/系统内录 区分会话标题。
- e2e(`e2e/src/recording.spec.ts`,5 用例):麦克风真链路用 `--use-fake-device-for-media-stream`(注意:headless shell 必须加 `--use-fake-ui-for-media-stream`,否则 gUM 音频报 NotSupportedError——旧 headless 无音频输入后端);权限拒绝用 init script 抛 NotAllowedError(clearPermissions 在 fake-ui 下不可靠);麦克风测试在配置 provider 后需 reload,否则服务端渲染的 configured 仍为 false、按钮禁用。
- 修复套件级顽疾:登录限流 20/5min 硬编码,全 suite ~19 次表单登录在同一个 5min 窗口内,文件顺序相关的边缘抖动。现 `VN_LOGIN_RATE_LIMIT` 可调(env.ts 默认 20 不变,e2e boot 设 200)。文档 `docs/web-recording.md` 更名为"网页录音的平台支持"并加入麦克风列。
- 验证:`pnpm -r typecheck`、`pnpm -r build`、API 全量 127 用例、e2e 全量 35 用例全过。
