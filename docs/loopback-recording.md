# 系统环回内录的平台支持

首页“内录系统声音”通过浏览器 `getDisplayMedia` 捕获正在播放的系统/标签页声音,
边录边传到同一套可恢复上传流水线(转写 → 摘要)。能否录到**系统声**由浏览器与
操作系统的捕获通道决定,分平台情况如下(核实于 2026-11)。

## 支持矩阵

| 平台 | 系统声内录 | 标签页声 | 条件 |
| --- | --- | --- | --- |
| Windows(Chromium) | ✅ | ✅ | 共享“整个屏幕”并勾选共享系统音频 |
| macOS 14.2+(Chrome 141+) | ✅ | ✅ | 经 Core Audio taps,无需虚拟声卡;共享“整个屏幕/窗口”并勾选共享系统音频 |
| macOS 14.1 及以下 / 旧 Chrome | ❌ | ✅ | 仅共享标签页并勾选共享标签页音频;全系统声需 BlackHole 等虚拟声卡 |
| Linux(Wayland + PipeWire) | ✅ | ✅ | 经 xdg-desktop-portal 捕获输出设备的 monitor;需较新 GNOME/KDE 发行版 |
| Linux(X11 / 旧 PulseAudio) | ❌ | ✅ | Chromium 不提供系统声共享,只能共享标签页音频 |
| Android(任何浏览器) | ❌ | ❌ | Chrome for Android 无 `getDisplayMedia`,见下文“移动端路径” |
| iOS / iPadOS(任何浏览器) | ❌ | ❌ | Safari 无 `getDisplayMedia` |
| Firefox(全平台) | ❌ | ❌ | 不捕获共享音频,界面显示“未捕获到音频”提示 |

Chromium 系浏览器(Chrome / Edge / Brave / Arc)行为一致;Safari 桌面端可共享
画面但无音频。所有平台要求**安全上下文**(HTTPS 或 localhost),否则入口按钮
禁用并显示提示。

## 使用要点

- 共享对话框必须勾选音频选项:共享“整个屏幕”才有系统声,只共享标签页则是标签页声。
- 捕获的音轨关闭了回声消除、降噪与自动增益——环回源本就是最终混音,再处理会失真。
- 录制格式为 Opus(WebM 优先,Firefox 环境回退 OGG);服务端按真实字节嗅探格式,
  沿用上传限制(默认最长 6 小时、2 GB)。
- 录音中的暂停/恢复在时间轴上是连续的;浏览器自带的“停止共享”等同“停止并转写”。
- 受 DRM 保护的内容(流媒体视频等)通常无法被捕获(画面黑屏或无声),这是浏览器
  的内容保护行为,不是本系统的限制。

## 错误提示对照

| 提示 | 触发原因 |
| --- | --- |
| 当前环境不支持内录 | 非 HTTPS、无 `getDisplayMedia`(移动端、Firefox 部分场景)或无 MediaRecorder |
| 未捕获到音频 | 共享时未勾选音频选项,或所选表面无音轨(Firefox、X11 共享屏幕) |
| 屏幕共享已取消 | 用户关闭了共享对话框 |
| 内录中断 | 分块上传彻底失败(会话状态变化且无法从内存恢复)或完成请求失败 |

## 移动端路径(未实现)

Android 10+ 的合法系统播放捕获通道是原生 API(MediaProjection +
AudioPlaybackCaptureConfiguration),浏览器无法使用;iOS 无对应公开 API。
如需支持,须开发原生伴侣应用:捕获 PCM → 编码 Opus → 复用现有
`/api/uploads/sessions` 可恢复上传。服务端无需改动;设计方案见
`.scratch/browser-loopback-recording/spec.md`。
