# 网页录音的平台支持(麦克风与系统内录)

首页"录音"卡提供两种捕获来源,边录边传到同一套可恢复上传流水线(转写 → 摘要):

- **录麦克风**:`getUserMedia`,浏览器回声消除/降噪/自动增益开启,适合语音备忘
  与口述。所有支持 `getUserMedia` + `MediaRecorder` 的浏览器(含移动端)可用。
- **录系统声音**(内录):`getDisplayMedia` 捕获系统/标签页正在播放的声音,浏览器
  DSP 关闭(环回源本就是最终混音)。能否录到**系统声**由操作系统捕获通道决定。

核实于 2026-11。所有来源都要求**安全上下文**(HTTPS 或 localhost)。

## 支持矩阵

| 平台 | 麦克风 | 系统声内录 | 标签页声 | 条件 |
| --- | --- | --- | --- | --- |
| Windows(Chromium) | ✅ | ✅ | ✅ | 共享"整个屏幕"并勾选共享系统音频 |
| macOS 14.2+(Chrome 141+) | ✅ | ✅ | ✅ | 经 Core Audio taps,无需虚拟声卡;共享"整个屏幕/窗口"并勾选共享系统音频 |
| macOS 14.1 及以下 / 旧 Chrome | ✅ | ❌ | ✅ | 仅共享标签页并勾选共享标签页音频;全系统声需 BlackHole 等虚拟声卡 |
| Linux(Wayland + PipeWire) | ✅ | ✅ | ✅ | 经 xdg-desktop-portal 捕获输出设备的 monitor;需较新 GNOME/KDE 发行版 |
| Linux(X11 / 旧 PulseAudio) | ✅ | ❌ | ✅ | Chromium 不提供系统声共享,只能共享标签页音频 |
| Android(Chrome) | ✅ | ❌ | ❌ | 无 `getDisplayMedia`;麦克风录音可用,系统声见"移动端路径" |
| iOS / iPadOS(Safari 14.3+) | ✅ | ❌ | ❌ | 无 `getDisplayMedia`;麦克风录音可用,系统声见"移动端路径" |
| Firefox(桌面) | ✅ | ❌ | ❌ | 不捕获共享音频,界面显示"未捕获到音频"提示 |
| Safari(桌面 14.1+) | ✅ | ❌ | ❌ | 同上 |

`getDisplayMedia` 仅 Chromium 系(Chrome / Edge / Brave / Arc)支持。
能力检测按来源独立:系统声按钮在无 `getDisplayMedia` 的浏览器上单独禁用,
麦克风录音不受影响。

## 使用要点

- 系统内录必须在共享对话框勾选音频选项:共享"整个屏幕"才有系统声,只共享标签页
  则是标签页声。
- 麦克风来源开启回声消除、降噪与自动增益;环回来源关闭全部 DSP——环回源本就是
  最终混音,再处理会失真。
- 录制格式为 Opus(WebM 优先,Safari/Firefox 环境回退 OGG);服务端按真实字节
  嗅探格式,沿用上传限制(默认最长 6 小时、2 GB)。
- 录音中的暂停/恢复在时间轴上是连续的;浏览器自带的"停止共享"等同"停止并转写"。
- 受 DRM 保护的内容(流媒体视频等)通常无法被内录捕获(画面黑屏或无声),这是
  浏览器的内容保护行为,不是本系统的限制。

## 错误提示对照

| 提示 | 触发原因 |
| --- | --- |
| 当前环境不支持网页录音 | 非 HTTPS,或浏览器无 `getUserMedia` / `MediaRecorder` |
| 麦克风权限被拒绝 | 授权弹窗被拒或站点被禁止使用麦克风 |
| 未检测到可用的麦克风设备 | 无麦克风,或设备被其他应用独占(NotReadable) |
| 未捕获到音频 | 系统内录时未勾选音频选项,或所选表面无音轨(Firefox、X11 共享屏幕) |
| 屏幕共享已取消 | 用户关闭了共享对话框 |
| 录音中断 | 分块上传彻底失败(会话状态变化且无法从内存恢复)或完成请求失败 |

## 移动端系统声路径(未实现)

移动端浏览器已支持**麦克风**录音;无法实现的只有**系统声内录**:Android 10+
的合法捕获通道是原生 API(MediaProjection + AudioPlaybackCaptureConfiguration),
浏览器无法使用;iOS 无对应公开 API。如需支持,须开发原生伴侣应用:捕获 PCM →
编码 Opus → 复用现有 `/api/uploads/sessions` 可恢复上传。服务端无需改动;
设计方案见 `.scratch/browser-loopback-recording/spec.md` 与
`.scratch/browser-mic-recording/spec.md`。
