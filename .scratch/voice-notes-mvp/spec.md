# Voice Notes MVP

Status: ready-for-agent

## Problem Statement

用户需要把会议、访谈和其他语音内容可靠地转成可检索、可修订、可分享的文字成果。现有通用模型接口通常只解决单次转录或摘要调用，没有覆盖大文件上传、说话人和时间轴、失败恢复、人工修订、摘要覆盖保护、分享控制、数据保留以及自托管运维。用户还需要自由选择 OpenAI、ElevenLabs 或 OpenAI-compatible 服务，而不是把内容与凭证锁定到单一供应商。

首版必须优先解决个人用户的完整闭环，并能通过 Docker Compose 在单机上稳定运行。虽然首版只允许一个登录用户，数据模型不能建立在“永远只有一个用户”的假设上，否则以后支持多账号和团队工作空间时会产生高风险的数据归属迁移。

## Solution

提供一个名为 Voice Notes（语音摘要）的自托管 Web 应用。用户初始化实例并登录后，可以分块上传音频或视频；系统通过可配置的转录供应商异步生成带时间戳和说话人的转录稿，再通过独立配置的摘要供应商生成一份可编辑摘要。用户可以联动播放媒体、修订转录稿、确认摘要预览、管理结构化待办事项、全文搜索、导出，并创建可撤销、可设密码和有效期的只读分享。

系统采用工作空间作为所有内容的归属与授权边界。首版自动创建一个个人工作空间且不显示工作空间切换器，但所有资源、查询、唯一约束和授权判断都显式包含工作空间。转录和摘要生成作为两个持久化、可重试、幂等的处理阶段运行；供应商通过能力型适配器接入且不自动跨供应商回退。媒体首版保存在 Docker 数据卷中，但通过不透明 key 的 MediaStore 接口访问，为以后增加 S3-compatible 存储保留真实接缝。

## User Stories

### 初始化与认证

1. 作为首次部署者，我希望通过网页初始化 Instance，从而无需手工修改数据库即可开始使用。
2. 作为首次部署者，我希望设置邮箱、显示名和密码，从而创建唯一的首版 User。
3. 作为首次部署者，我希望初始化同时创建 Personal Workspace 和 Workspace Owner Membership，从而让所有内容从第一天拥有明确归属。
4. 作为部署者，我希望初始化操作只能成功一次，从而避免第二个用户绕过首版单用户限制。
5. 作为 User，我希望使用邮箱和密码登录，从而访问自己的 Personal Workspace。
6. 作为 User，我希望安全退出并撤销当前会话，从而防止共享设备继续访问内容。
7. 作为 User，我希望登录会话在合理时间后过期，从而降低长期 Token 泄露风险。
8. 作为 User，我希望在配置 SMTP 后重置密码，从而在忘记密码时恢复访问。
9. 作为 User，我希望切换中文或英文界面，从而使用熟悉的 UI 语言。
10. 作为 User，我希望界面语言与转录语言彼此独立，从而用中文界面处理其他语言的 Recording。

### 首页与上传

11. 作为 User，我希望登录后直接进入 Personal Workspace 首页，从而不经过无意义的工作空间选择步骤。
12. 作为新 User，我希望首页突出唯一的“上传录音”主动作，从而立刻理解产品用途。
13. 作为 User，我希望上传 MP3、M4A、WAV、OGG、FLAC、MP4、MOV 或 WebM，从而处理常见音频和视频来源。
14. 作为 User，我希望在选择文件后看到名称、类型和大小，从而确认没有选错 Recording。
15. 作为 User，我希望系统拒绝超过实例限制的文件并说明限制，从而在上传前修正问题。
16. 作为 User，我希望默认能够上传最长 6 小时、最大 2 GB 的文件，从而处理长会议或访谈。
17. 作为 User，我希望大文件分块上传，从而避免单个长请求失败。
18. 作为 User，我希望网络中断后继续未完成上传，从而不必从头传输大文件。
19. 作为 User，我希望刷新页面后仍能恢复有效的上传会话，从而应对浏览器意外关闭。
20. 作为 User，我希望取消未完成上传，从而停止传输并释放临时空间。
21. 作为 System Administrator，我希望过期的临时上传自动清理，从而避免磁盘被废弃分块占满。
22. 作为 User，我希望上传前选择自动检测或指定转录语言，从而提高 Transcript 准确性。
23. 作为 User，我希望开启或关闭说话人分离，从而适配多人会议或单人口述。
24. 作为 User，我希望可选填写预计说话人数，从而向支持该能力的 Transcription Provider 提供提示。
25. 作为 User，我希望选择 Note 语言，从而让输出符合阅读者需要。
26. 作为 User，我希望选择是否在转录成功后自动生成 Note，从而控制处理流程和费用。
27. 作为 User，我希望系统记住上次上传设置，从而减少重复配置。
28. 作为 User，我希望上传前看到将使用的 Transcription Provider、Summary Provider 和模型，从而了解数据流向。
29. 作为 User，我希望系统通过实际媒体探测验证文件，而不是只信任扩展名，从而得到明确且安全的错误。
30. 作为 User，我希望上传视频时仅使用其音轨进行处理，从而不为视觉内容支付不必要成本。

### 异步处理

31. 作为 User，我希望上传完成后自动进入等待转录状态，从而不需要启动第二个流程。
32. 作为 User，我希望看到“已上传、等待转录、转录中、等待生成摘要、生成摘要中、已完成”等清晰状态，从而知道系统正在做什么。
33. 作为 User，我希望转录失败与摘要生成失败显示为不同状态，从而知道应重试哪个 Processing Stage。
34. 作为 User，我希望失败状态提供安全、可操作的错误说明，从而不需要查看服务器日志才能处理常见问题。
35. 作为 User，我希望只重试失败的 Processing Stage，从而避免重复调用已经成功且可能收费的供应商。
36. 作为 User，我希望重试前看到当前供应商和模型，从而避免无意使用改变后的配置。
37. 作为 User，我希望请求取消正在进行的处理，从而停止不再需要的工作。
38. 作为 User，我希望取消界面说明第三方调用可能无法立即停止且费用可能已经产生，从而形成正确预期。
39. 作为 User，我希望刷新或重新登录后仍能看到真实处理状态，从而不依赖浏览器内存保存进度。
40. 作为 User，我希望 Worker 崩溃后任务能够恢复，从而不让 Voice Session 永久停留在处理中。
41. 作为 User，我希望同一处理结果不会因队列重复投递而被写入两次，从而避免重复 Transcript、Note 或 Action Item。
42. 作为 User，我希望 Summary Provider 失败不会破坏已经成功的 Transcript，从而可以稍后单独重试。
43. 作为 User，我希望系统不会未经允许自动切换到其他供应商，从而控制成本、隐私边界和输出质量。
44. 作为 System Administrator，我希望查看队列深度、运行中阶段和失败尝试，从而诊断处理问题。
45. 作为 System Administrator，我希望对失败尝试发起受控重试，从而恢复因短暂依赖故障中断的处理。

### Recording 与播放

46. 作为 User，我希望在 Voice Session 详情页播放 Recording，从而核对 Transcript。
47. 作为 User，我希望看到简洁波形和当前播放时间，从而快速定位内容。
48. 作为 User，我希望调整播放速度，从而提高复核效率。
49. 作为 User，我希望前进或后退 10 秒，从而方便重复听取片段。
50. 作为 User，我希望点击 Transcript Segment 后跳转到对应时间，从而验证具体文本。
51. 作为 User，我希望播放时高亮当前 Transcript Segment，从而保持音频与文字上下文一致。
52. 作为 User，我希望媒体读取支持安全的 Range 请求，从而快速定位且无需重新下载整个大文件。
53. 作为 User，我希望删除 Recording 后仍可保留 Transcript 和 Note，从而减少敏感媒体或磁盘占用。
54. 作为 User，我希望删除 Recording 前看到不可恢复提示，从而理解之后无法再次播放或重新转录。

### Transcript 与 Speaker

55. 作为 User，我希望看到按时间排序且带 Speaker 的 Transcript Segment，从而阅读多人内容。
56. 作为 User，我希望看到自动检测的语言，从而判断 Transcription Provider 是否正确识别内容。
57. 作为 User，我希望修改 Transcript Segment 文字，从而纠正专有名词和识别错误。
58. 作为 User，我希望为 Speaker 设置友好名称，从而把供应商标签替换为真实参与者姓名。
59. 作为 User，我希望一次重命名某个 Speaker 的全部片段，从而避免逐段修改。
60. 作为 User，我希望合并相邻且属于兼容 Speaker 的 Transcript Segment，从而修复不合理分段。
61. 作为 User，我希望编辑冲突不会静默覆盖较新的修改，从而保护已保存内容。
62. 作为 User，我希望每次 Transcript 修改增加 revision，从而让系统判断 Note 是否基于旧内容。
63. 作为 User，我希望 Transcript 修改后看到 Note“可能已过期”的提示，从而决定是否重新生成。
64. 作为 User，我希望首版不显示复杂的片段拆分或时间轴编辑工具，从而保持界面聚焦。

### Note 与 Note Preview

65. 作为 User，我希望转录成功后自动生成一份当前 Note，从而快速得到可阅读成果。
66. 作为 User，我希望 Note 默认包含概述、主题与关键观点、决策事项和待办事项，从而得到一致结构。
67. 作为 User，我希望直接编辑 Note 的标题、段落和列表，从而修订模型输出。
68. 作为 User，我希望编辑器明确显示保存中、已保存或冲突状态，从而知道修改是否持久化。
69. 作为 User，我希望一个 Voice Session 首版只有一份当前 Note，从而避免多文档管理复杂度。
70. 作为 User，我希望重新生成 Note 时先得到 Note Preview，从而不覆盖人工编辑内容。
71. 作为 User，我希望比较当前 Note 与 Note Preview 的主要变化，从而决定是否接受候选内容。
72. 作为 User，我希望接受 Note Preview 后原子替换当前 Note 和候选 Action Item，从而避免正文与待办不一致。
73. 作为 User，我希望拒绝 Note Preview 后当前 Note 完全不变，从而安全尝试重新生成。
74. 作为 User，我希望每个 Voice Session 最多只有一个待处理 Note Preview，从而避免候选内容歧义。
75. 作为 User，我希望 Note 保留生成时使用的 Transcript revision 和供应商信息，从而理解来源。
76. 作为 User，我希望模型建议更合适的 Voice Session 标题，从而更容易识别内容。
77. 作为 User，我希望模型不能覆盖我已经手动修改的标题，从而保留人工决定。

### Action Item

78. 作为 User，我希望从 Note 中得到结构化 Action Item，从而可以独立查看和操作待办。
79. 作为 User，我希望编辑 Action Item 内容，从而修正模型提取结果。
80. 作为 User，我希望为 Action Item 设置可选截止日期，从而记录承诺时间。
81. 作为 User，我希望为 Action Item 设置自由文本负责人，从而记录尚未成为 Workspace Member 的参与者。
82. 作为未来团队 Workspace Member，我希望 Action Item 能关联 Workspace Member，从而支持成员级待办视图。
83. 作为 User，我希望标记 Action Item 已完成或重新打开，从而追踪执行状态。
84. 作为 User，我希望在独立待办页面跨 Note 查看所有 Action Item，从而集中处理工作。
85. 作为 User，我希望按完成状态和截止日期筛选 Action Item，从而优先处理重要事项。
86. 作为 User，我希望接受新的 Note Preview 时明确处理已手工修改的 Action Item，从而避免无提示丢失工作。

### 查找与组织

87. 作为 User，我希望首页看到最近的 Voice Session，从而快速继续工作。
88. 作为 User，我希望语音会话列表显示标题、日期、时长和处理状态，从而快速判断内容。
89. 作为 User，我希望搜索 Voice Session 标题，从而通过名称定位内容。
90. 作为 User，我希望全文搜索 Transcript，从而找到说过的具体内容。
91. 作为 User，我希望全文搜索 Note，从而找到整理后的结论。
92. 作为 User，我希望按日期范围和处理状态筛选 Voice Session，从而缩小结果。
93. 作为 User，我希望创建 Workspace 范围的 Tag，从而按个人方式组织 Voice Session。
94. 作为 User，我希望给 Voice Session 添加或移除 Tag，从而调整分类。
95. 作为 User，我希望按 Tag 筛选 Voice Session，从而查看相关内容。
96. 作为 User，我希望搜索索引延迟时权威内容仍保持正确，从而避免索引故障破坏编辑结果。
97. 作为 User，我希望删除内容后搜索结果及时消失，从而不通过搜索访问 Recycle Bin 或已清除内容。

### Share

98. 作为 User，我希望为 Note 创建只读 Share，从而向未登录的阅读者发布摘要。
99. 作为 User，我希望 Share 默认只包含 Note，从而遵循最小披露原则。
100. 作为 User，我希望创建 Share 时显式选择是否包含完整 Transcript，从而按接收者需要披露内容。
101. 作为 User，我希望 Share 永不包含 Recording，从而不通过公共链接暴露原始媒体。
102. 作为 User，我希望为 Share 设置密码，从而增加访问保护。
103. 作为 User，我希望为 Share 设置失效时间，从而限制长期暴露。
104. 作为 User，我希望同一 Note 创建多个独立 Share，从而分别发给不同接收者。
105. 作为 User，我希望单独撤销某个 Share 而不影响其他 Share，从而精确控制访问。
106. 作为外部阅读者，我希望通过有效链接读取被允许的内容，从而无需创建 User。
107. 作为外部阅读者，我希望受密码保护的 Share 在解锁后可阅读，从而获得受控访问。
108. 作为外部阅读者，我希望失效、撤销或关联 Voice Session 被删除时无法继续访问，从而尊重内容所有者决定。
109. 作为 User，我希望查看 Share 的创建时间、状态、最后访问时间和访问次数，从而审查分享情况。
110. 作为 User，我希望 Share URL 不暴露内部资源 ID，从而降低枚举风险。
111. 作为内容所有者，我希望分享页禁止搜索引擎索引且不加载第三方分析脚本，从而减少意外传播。
112. 作为 Instance 操作者，我希望 Share 解锁受到速率限制，从而降低密码猜测风险。

### 导出

113. 作为 User，我希望导出 Markdown Note，从而在其他文本工具中继续使用。
114. 作为 User，我希望导出 PDF Note，从而发送稳定版式文档。
115. 作为 User，我希望导出纯文本 Transcript，从而用于其他文字处理流程。
116. 作为 User，我希望导出内容反映当前已保存版本，从而避免下载过期内容。
117. 作为 User，我希望导出失败时收到可操作通知，从而能够重试。

### 保留、删除与 Recycle Bin

118. 作为 User，我希望 Recording 默认永久保留，从而不发生意外数据丢失。
119. 作为 User，我希望设置 7、30、90 或 180 天 Retention Policy，从而自动控制媒体保留期。
120. 作为 User，我希望 Retention Policy 只删除 Recording 而保留 Transcript 和 Note，从而保留文字成果。
121. 作为 User，我希望到期删除前收到应用内提醒，从而有机会延长保留期。
122. 作为 User，我希望删除 Voice Session 时将其放入 30 天 Recycle Bin，从而可以恢复误删内容。
123. 作为 User，我希望 Voice Session 进入 Recycle Bin 时全部 Share 立即失效，从而避免已删除内容继续公开。
124. 作为 User，我希望从 Recycle Bin 恢复 Voice Session，从而撤销误删操作。
125. 作为 User，我希望提前永久删除 Recycle Bin 中的 Voice Session，从而立即清除敏感数据。
126. 作为 User，我希望 30 天后系统自动永久清除 Voice Session 及关联媒体和派生数据，从而完成删除承诺。
127. 作为 Instance 操作者，我希望删除流程在数据库和 MediaStore 之间可重试，从而不会留下无法追踪的孤儿文件。
128. 作为 User，我希望永久删除完成后搜索、分享、导出和媒体接口都无法访问资源，从而确认数据已清除。

### Provider Configuration

129. 作为 System Administrator，我希望分别配置默认 Transcription Provider 和 Summary Provider，从而按能力选择服务。
130. 作为 System Administrator，我希望配置 OpenAI 转录，从而使用常见外部服务生成 Transcript。
131. 作为 System Administrator，我希望配置 ElevenLabs 转录，从而可以选择另一种转录能力。
132. 作为 System Administrator，我希望配置 OpenAI 摘要，从而生成结构化 Note。
133. 作为 System Administrator，我希望配置 OpenAI-compatible Chat endpoint，从而使用兼容模型生成 Note。
134. 作为 System Administrator，我希望保存前验证 Provider Configuration，从而尽早发现 URL、密钥、模型或参数错误。
135. 作为 System Administrator，我希望 API 密钥以加密形式保存且无法从界面读回明文，从而降低凭证泄露风险。
136. 作为未来 Workspace Administrator，我希望工作空间可以按能力覆盖实例默认配置，从而支持不同成本或隐私要求。
137. 作为未来 Workspace Administrator，我希望使用实例默认配置时看不到实例凭证明文，从而维持权限隔离。
138. 作为 User，我希望无有效 Provider Configuration 时上传流程明确阻止处理，从而避免任务无期限失败。
139. 作为 User，我希望供应商失败后手动选择重试或修改配置，从而不发生自动跨供应商回退。
140. 作为 System Administrator，我希望查看音频分钟数、模型 Token 和估算成本，从而理解外部服务用量。

### 设置、通知与运维

141. 作为 User，我希望设置默认转录语言、说话人分离、Note 语言和自动摘要，从而减少每次上传配置。
142. 作为 User，我希望收到转录失败和摘要生成失败的应用内通知，从而及时处理问题。
143. 作为 User，我希望在配置 SMTP 后收到处理失败邮件，从而在离开页面时仍能获知故障。
144. 作为 User，我希望“处理完成”邮件默认关闭且可自行开启，从而避免不需要的邮件。
145. 作为 System Administrator，我希望配置上传大小、媒体时长和并发限制，从而保护单节点资源。
146. 作为 System Administrator，我希望查看数据库、Redis、Worker 和 MediaStore 健康状态，从而定位部署故障。
147. 作为 System Administrator，我希望查看磁盘使用、队列深度和失败 Processing Attempt，从而预防容量或任务问题。
148. 作为 System Administrator，我希望默认不发送产品遥测，从而保持自托管隐私预期。
149. 作为 System Administrator，我希望显式开启匿名运行指标，从而在需要时获得基础运维数据。
150. 作为 Instance 操作者，我希望使用 Docker Compose 一次启动 Web、API、Worker、PostgreSQL 和 Redis，从而简化部署。
151. 作为 Instance 操作者，我希望每个核心容器提供存活和就绪检查，从而自动判断可用性。
152. 作为 Instance 操作者，我希望通过可选 Caddy 配置启用 HTTPS，从而安全暴露实例。
153. 作为 Instance 操作者，我希望获得数据库和媒体卷备份恢复说明，从而应对机器故障。
154. 作为 Instance 操作者，我希望恢复后执行完整性检查，从而发现数据库与媒体备份不一致。
155. 作为 Instance 操作者，我希望结构化日志携带请求和处理关联 ID 但不包含正文或密钥，从而兼顾诊断与隐私。

### 响应式与无障碍

156. 作为桌面 User，我希望 Transcript 和 Note 左右分栏，从而边听边编辑。
157. 作为窄屏 User，我希望使用 Note 与 Transcript 标签页，从而在有限宽度下正常操作。
158. 作为移动浏览器 User，我希望可以上传、播放、查看和进行基础文本编辑，从而处理紧急任务。
159. 作为键盘 User，我希望完成导航、播放、编辑、分享和对话框操作，从而无需鼠标。
160. 作为使用辅助技术的 User，我希望表单、状态、播放器和 Transcript 具有正确语义与标签，从而理解和操作页面。
161. 作为低视力 User，我希望文本和交互控件达到 WCAG AA 对比度，从而清晰阅读。
162. 作为偏好减少动态效果的 User，我希望界面尊重 reduced-motion，从而避免不适。
163. 作为 User，我希望浅色、深色和跟随系统主题都保持可读，从而适应不同环境。
164. 作为 User，我希望处理状态不仅通过颜色表达，从而不会因色觉差异遗漏信息。

### 安全与隐私

165. 作为 User，我希望系统在调用外部供应商前明确显示供应商，从而知道内容将发送到哪里。
166. 作为 User，我希望日志和异常追踪不包含 Recording、Transcript、Note、密码、密钥或 Share Token，从而保护内容。
167. 作为 User，我希望未授权请求无法通过猜测资源 ID 访问其他 Workspace 内容，从而为未来多账号提供真实隔离。
168. 作为 User，我希望所有 Workspace 查询同时匹配资源 ID 与 `workspace_id`，从而防止事后授权遗漏。
169. 作为 User，我希望并发编辑使用版本校验，从而不会静默覆盖更新。
170. 作为 System Administrator，我希望敏感设置变更、Share、删除和恢复产生不含正文的审计事件，从而保留安全轨迹。
171. 作为 Instance 操作者，我希望 FFmpeg 和 Worker 以非 root 身份并受 CPU、内存和时长限制，从而降低恶意媒体风险。
172. 作为 Instance 操作者，我希望 MediaStore 拒绝用户控制的路径片段，从而防止路径穿越。
173. 作为 User，我希望密码使用专用密码哈希算法，从而降低凭证数据库泄露风险。
174. 作为 User，我希望登录、Share 解锁、上传创建和处理重试受到速率限制，从而减少滥用。

## Implementation Decisions

### 产品范围与阶段

- 首版是单登录用户、Personal Workspace 优先的完整闭环。实例初始化后不开放第二个 User 注册、邀请或 User 切换。
- 多 User Personal Workspace 属于第二阶段；Team Workspace、邀请及 Workspace Owner/Administrator/Member 协作属于第三阶段。
- 首版仍完整建立 User、Workspace、Membership 和 workspace-scoped 资源归属。任何业务 Module 都不能依赖固定 User ID、固定 Workspace ID 或“表中只有一行”的假设。
- 浏览器录音、实时字幕、会议机器人、本地识别、外部集成和计费不会以隐藏开关或半成品入口进入首版。

### 系统形态

- 使用 pnpm TypeScript 单仓库，包含 Web Module、API Module、Worker Module 和共享领域 Module。
- Web 使用 Next.js；API 使用 Fastify；异步处理使用 BullMQ；权威数据使用 PostgreSQL 和 Drizzle；Redis 承担队列、短期租约辅助和限流状态；FFmpeg 承担媒体探测与音轨规范化。
- Web、API 和 Worker 是部署单元，不应各自复制领域状态转换、权限或配置解析规则。共享领域 Module 提供这些深实现，调用者只依赖小而稳定的 interface。
- 首版部署目标是单节点 Docker Compose。Redis 队列状态不是业务事实唯一来源；持久化 Processing Stage 和 Processing Attempt 才是恢复依据。

### 主要模块与接缝

- **Identity Module**：封装一次性初始化、密码身份、浏览器会话、密码重置和唯一 User 约束。interface 返回认证结果和当前 User，不向调用者暴露 Token 哈希或密码实现。
- **Workspace Access Module**：封装 Workspace 归属与角色授权。所有资源加载操作都要求 workspace 上下文，并在持久化查询中同时匹配资源 ID 与 `workspace_id`。
- **Upload Module**：封装上传会话、分块提交、进度查询、校验、完成和过期清理。完成前不创建正式 Recording。
- **Media Module**：通过 MediaStore interface 封装媒体创建、追加、完成、Range 读取、stat 和删除。首版 adapter 是 LocalMediaStore；未来 S3MediaStore 使用同一不透明 key 语义。
- **Processing Module**：封装持久化 Processing Stage、Processing Attempt、状态转换、租约、心跳、幂等完成、协作式取消和阶段级重试。
- **Provider Module**：分别定义 Transcription Provider 和 Summary Provider interface。真实 provider adapter 与测试 adapter 都满足相同 interface；领域结果不泄露供应商响应对象。
- **Transcript Module**：封装 Transcript revision、Speaker 重命名、Transcript Segment 修改和相邻合并约束。
- **Note Module**：封装当前 Note、Note Preview、接受/拒绝、过期判断、富文本投影和并发版本。
- **Action Item Module**：封装 Note 关联、排序、负责人、截止日期和完成状态。
- **Discovery Module**：封装 Tag、筛选和可重建全文搜索投影；搜索投影不是内容权威来源。
- **Share Module**：封装高熵 Token、密码、失效、撤销、内容范围和访问计数。外部访问只能得到明确发布的 Note 和可选 Transcript。
- **Lifecycle Module**：封装 Recording Retention Policy、Recycle Bin、恢复和永久清除。数据库状态与 MediaStore 删除必须可重试并最终收敛。
- **Export Module**：封装 Markdown、PDF 和纯文本 Transcript 投影，读取当前已保存版本。
- **Operations Module**：封装健康、用量、通知、审计和安全日志摘要，不提供常规正文浏览能力。

### 身份与 Workspace 数据

- `users` 保存规范化唯一邮箱、显示名、locale、系统管理员标志、禁用时间和审计时间。
- `auth_identities` 将密码身份与 User 分离，并为以后增加邮箱魔法链接或 OIDC 保留扩展点；密码使用 Argon2id。
- `auth_sessions` 和 `auth_tokens` 只保存 Token 哈希、用途、过期和撤销信息。浏览器使用 HttpOnly、Secure、SameSite Cookie，并为状态变更提供 CSRF 防护。
- `workspaces` 区分 personal 和 team；个人工作空间拥有唯一的 personal owner。首版初始化事务创建一条 personal workspace。
- `workspace_memberships` 对 Workspace 与 User 联合唯一，并保存 owner/admin/member 角色。首版只创建 owner；后续启用完整角色矩阵。
- 团队邀请结构可以随初始 schema 建立，但首版不公开对应 interface。

### 上传、Voice Session 与 Recording 数据

- `upload_sessions` 保存 Workspace、创建者、原文件信息、声明大小、分块状态、临时 storage key、校验和、状态和过期时间。
- 上传接受 MP3、M4A、WAV、OGG、FLAC、MP4、MOV 和 WebM；默认上限为 2 GB 与 6 小时，System Administrator 可调整。
- 服务端同时校验大小、magic bytes、FFmpeg 探测结果、媒体时长和允许的容器/编码；不信任扩展名或客户端 MIME。
- 上传完成通过原子完成语义把临时对象变为正式 Recording，并创建 Voice Session。重复完成请求返回同一个结果，不创建第二份 Recording。
- `voice_sessions` 保存 Workspace、创建者、当前标题、模型建议标题、标题人工编辑时间、语言、说话人设置、自动摘要设置和 Recycle Bin 时间。
- `recordings` 与 Voice Session 一对一，保存不透明 storage key、原文件名、媒体类型、大小、时长、校验和、探测信息和 retention 时间。
- 原始视频可按 Retention Policy 保留；FFmpeg 可以创建同生命周期的音频衍生物，但不创建或保留转码后视频副本。

### Processing Stage 与 Provider Configuration

- 每个 Voice Session 最多有一个 transcription Processing Stage 和一个 summary Processing Stage。阶段拥有当前状态和成功 attempt；每次执行创建独立 Processing Attempt。
- 用户可见状态从两个 Processing Stage 和 Voice Session 回收状态推导，不在多张表复制聚合状态。
- Processing Attempt 保存 attempt number、幂等键、Provider Configuration 引用、供应商/模型/非敏感参数快照、外部请求 ID、租约、心跳、安全错误摘要和起止时间。
- Worker 获取租约后执行；心跳过期的未完成 attempt 可以安全重新入队。完成写入使用事务或 compare-and-set，迟到结果不能覆盖新的成功结果。
- 取消是请求状态；Provider adapter 支持取消时尝试传递，否则在外部调用返回后丢弃不再有效的结果。
- 重试只重试目标阶段。Note 生成阶段重试复用当前 Transcript，不重新调用 Transcription Provider。
- Provider Configuration 按 transcription 与 summary 两种 capability 分别解析。Workspace 有效配置优先于 Instance 默认配置；无有效配置时在开始处理前失败。
- 首版 provider adapter 包括 OpenAI transcription、ElevenLabs transcription、OpenAI summary 和 OpenAI-compatible summary。
- Provider Configuration 保存 provider、model、认证加密凭证和经过 adapter 校验的非敏感 options。密钥由环境提供的版本化主密钥进行 AEAD 加密；明文永不返回客户端。
- 处理不进行自动跨供应商回退。配置变更不会改变已经运行中的 attempt，但后续手动重试使用新的有效配置并显示供应商和模型。
- 未来本地识别通过独立进程或 sidecar adapter 满足 Transcription Provider interface，不向现有表添加本地模型专用列。

### Transcript、Note 与 Action Item 数据

- `transcripts` 与 Voice Session 一对一，保存检测语言、当前 revision、生成元数据和审计时间。
- `speakers` 保存 Voice Session 范围内稳定内部 ID、供应商标签、显示名和排序。重命名 Speaker 不批量复制文本。
- `transcript_segments` 保存 Transcript、Speaker、顺序、开始/结束毫秒、文字和人工编辑时间。时间必须非负且结束晚于开始。
- 修改 Transcript Segment、重命名 Speaker 或合并片段后增加 Transcript revision。合并只允许同一 Transcript 中相邻且时间顺序有效的片段。
- `notes` 与 Voice Session 一对一。编辑器结构化 JSON 是正文权威格式；Markdown 和纯文本是用于导出与搜索的投影。
- Note 保存 `generated_from_transcript_revision`。当它小于当前 Transcript revision 时，应用显示“可能已过期”。
- `note_previews` 保存候选正文、候选 Action Item 和来源 revision。每个 Voice Session 最多一个未处理预览。
- 接受 Note Preview 必须在单个事务中替换 Note 投影、处理候选 Action Item 并关闭 Preview；拒绝 Preview 不改变当前 Note。
- Action Item 保存正文、排序、可选截止日期、完成时间、可选 User 负责人和可选自由文本负责人。首版只有自由文本或唯一 User，但 schema 支持未来 Workspace Member。
- 接受 Preview 时若现有 Action Item 有人工编辑，界面必须明确展示替换影响，不允许静默丢失。

### 搜索、Tag、Share 与导出

- Tag 名称在 Workspace 内唯一；Voice Session 与 Tag 是多对多关系，并保证两侧 Workspace 一致。
- 每个 Voice Session 拥有可重建搜索投影，包含标题、Transcript 纯文本、Note 纯文本和 PostgreSQL 全文向量。
- 中文与英文首版使用规范化、PostgreSQL 全文能力和 trigram 模糊匹配；不引入专用搜索集群。
- Share 关联 Voice Session，保存创建者、Token 哈希、可选密码哈希、是否包含 Transcript、失效、撤销和访问统计。
- Share Token 使用至少 256 bit 随机熵；明文只在创建响应中返回。Share URL 不包含内部资源 ID。
- Share 默认发布 Note，只有显式选择时发布 Transcript，永不发布 Recording。
- Share 页面返回 noindex/nofollow 指令，不包含第三方分析脚本，并对解锁尝试限流。
- Markdown、PDF 和纯文本 Transcript 导出读取当前保存版本。耗时导出可异步完成并通过 Notification 报告结果。

### Retention Policy 与删除

- Recording 默认永久保留；Workspace 可选择 7、30、90 或 180 天 Retention Policy。
- 到期清理只永久删除 Recording 及媒体衍生物，不删除 Transcript、Note 或 Action Item。
- 删除 Voice Session 设置 `deleted_at` 和 30 天后的 `purge_after`，并在同一业务操作中使全部 Share 不可访问。
- Recycle Bin 内容不出现在普通列表、搜索和分享接口中。恢复清除回收状态，但不自动恢复已经撤销的 Share。
- 永久清除通过可重试生命周期流程删除 MediaStore 对象和数据库关联数据。流程必须处理“文件已不存在”和“数据库重试”等幂等场景。

### API 合同

- 官方 Web 使用版本化内部 HTTP interface；首版不承诺第三方兼容性，也不签发外部 API Token。
- 初始化 interface 提供状态查询和一次性初始化。初始化完成后，写入接口永久拒绝再次调用。
- 认证 interface 提供登录、退出、当前 User、忘记密码和重置密码。
- 上传 interface 提供创建上传、查询偏移或完成分块、提交分块、完成和取消。
- Voice Session interface 提供列表、详情、标题/设置更新、移入 Recycle Bin、恢复、永久删除和单独删除 Recording。
- Processing interface 提供转录重试、Note 生成、取消和状态查询。
- Transcript interface 提供片段更新、相邻合并和 Speaker 更新，所有写操作携带预期 revision。
- Note interface 提供当前 Note 更新、生成 Preview、接受 Preview 和拒绝 Preview，所有写操作携带预期版本。
- Action Item interface 提供创建、更新、排序、完成、重新打开和删除。
- Share interface 提供列表、创建、修改、撤销，以及匿名读取与密码解锁。
- Tag interface 提供 Workspace 范围 CRUD 和 Voice Session 关联。
- Export interface 提供 markdown、pdf 和 transcript-text 三种格式。
- Settings interface 提供 User 偏好、Workspace 默认处理设置、按 capability 的 Provider Configuration 验证和保存。
- Operations interface 提供 Instance 设置、健康、用量和 Processing Attempt 诊断/重试；不提供常规正文浏览能力。
- 所有内容更新使用乐观并发。版本冲突返回当前版本和稳定冲突错误，不执行静默覆盖。
- 错误响应使用稳定错误码、安全用户文案和 request ID；供应商原始响应、密钥和正文不进入客户端错误。

### UI 与交互

- 主导航为首页、语音会话、待办事项和设置。只有一个 Workspace 时不显示切换器。
- 首页突出上传入口、最近 Voice Session 和处理中状态，不展示空洞的 AI 营销模块。
- 桌面详情页采用 Recording 播放器在上、Transcript 与 Note 双栏；窄屏切换为 Note/Transcript 标签页。
- 播放器提供波形、播放/暂停、时间、倍速和前后 10 秒；Transcript Segment 与播放位置双向联动。
- 视觉系统使用中性灰、暖白和单一克制强调色；避免大面积渐变、玻璃拟态、夸张圆角和拟人化 AI 图标。
- 支持浅色、深色和跟随系统；支持中文和英文；所有关键状态使用文字或图标，不只使用颜色。
- 桌面端提供完整编辑，移动端提供上传、阅读、播放和基础文字编辑，不提供复杂 Transcript 合并操作。
- 所有表单、菜单、对话框、播放器和编辑器提供键盘路径、可见焦点、语义标签、WCAG AA 对比度和 reduced-motion。

### 通知、用量与审计

- Notification 至少覆盖转录失败、Note 生成失败、Recording 到期提醒以及异步导出完成/失败。
- SMTP 配置后用于密码重置和处理失败邮件；处理完成邮件默认关闭并由 User 开启。
- 用量按 Workspace、Voice Session、Processing Attempt、provider 和 capability 记录音频秒数、Token 和估算成本。首版记录但不执行计费或 Workspace 配额。
- 审计事件覆盖 Provider Configuration、Share、删除、恢复和 Instance 设置变更，只保存资源 ID、安全摘要、结果和时间。
- 结构化日志携带 request ID、Voice Session ID、Processing Stage ID 和 attempt ID，不记录 Recording、Transcript、Note、密码、密钥或 Share Token。

### Docker Compose 与运维

- Compose 启动 Web、API、Worker、PostgreSQL 和 Redis；Caddy 是可选 HTTPS 反向代理。
- PostgreSQL 和媒体使用持久卷；Redis 持久化可选，因为业务恢复依据来自 PostgreSQL 的 Processing Stage。
- 数据库 migration 由明确的单次任务执行，不能由多个副本并发运行。
- 所有核心服务提供 liveness 和 readiness；readiness 检查数据库、Redis 和 MediaStore 基础可用性。
- 配置示例覆盖数据库、Redis、会话密钥、凭证加密主密钥、公开 URL、SMTP、上传限制、并发和可选匿名指标。
- 备份说明同时覆盖 PostgreSQL 与媒体卷，要求一致时间点，并定义恢复后的引用完整性与缺失媒体检查。
- 首版明确是单节点部署，不承诺水平扩展、共享文件系统或 S3-compatible 存储。

### 安全

- API、Worker 和 FFmpeg 以非 root 身份运行；FFmpeg 执行受 CPU、内存、输出大小、媒体时长和进程超时限制。
- MediaStore key 由服务端生成且保持不透明；任何客户端文件名都不能成为路径片段。
- 媒体读取必须经过认证授权或 Share 明确能力；首版 Share 永远没有 Recording 能力。
- 登录、Share 解锁、上传创建、初始化和处理重试执行差异化限流。
- Provider credential、密码、会话 Token、一次性 Token、Share Token 和 Share 密码均采用适合其用途的加密或哈希，不以明文持久化。
- 默认关闭产品遥测。启用匿名指标不允许携带内容、文件名、邮箱、密钥或稳定跨实例 User 标识。

## Testing Decisions

### 主要测试接缝

- 主要且最高的测试接缝是**已部署应用的用户可见 interface**。测试通过真实浏览器与 HTTP 驱动 Web、API 和 Worker，并使用真实 PostgreSQL、Redis 及临时目录上的 LocalMediaStore。
- OpenAI、ElevenLabs 和 OpenAI-compatible 作为真正外部依赖，通过受控模拟端点或测试 adapter 替换。测试仍从应用 interface 发起行为并观察页面、HTTP、公开 Share 和最终资源结果，不直接操纵内部表来制造成功路径。
- 核心验收链只有这一条高层接缝：初始化 → 登录 → 可恢复上传 → 转录 → Note → 修订 → Share → 删除/恢复。它应覆盖尽可能多的领域行为，减少每个内部 Module 各自拥有一套重复测试。

### 好测试的标准

- 断言用户或调用者可观察的行为：状态、响应、可访问内容、错误、重试结果、媒体是否可读取，以及跨重启后的结果。
- 不断言私有函数调用次数、队列内部对象形状、ORM 查询文本、UI 内部组件树或未承诺的供应商请求字段。
- 测试在不改变外部行为的内部重构后应继续通过。
- 时间、随机 Token、供应商响应和队列调度使用受控依赖，避免 sleep、真实网络和脆弱时序断言。
- 每个失败测试都应说明用户行为或 interface 契约被破坏，而不是仅说明某个实现细节改变。

### 端到端行为测试

- 初始化只成功一次，并原子创建唯一 User、Personal Workspace 和 Owner Membership。
- 登录、退出、会话过期、密码错误和 SMTP 可用时的密码重置。
- 支持格式上传、无效媒体、超限媒体、分块乱序/重复、网络中断恢复、取消和临时清理。
- 完整处理链、自动生成 Note、转录失败、Note 生成失败、阶段重试、取消、Worker 崩溃恢复和重复投递幂等。
- 播放、Range、点击 Transcript Segment 跳转、当前 Segment 高亮和删除 Recording 后不可播放。
- Transcript Segment 编辑、Speaker 统一重命名、相邻合并、revision 冲突和 Note 过期提示。
- Note Preview 生成、拒绝、接受、并发冲突和人工 Action Item 影响确认。
- Action Item CRUD、完成/重开、截止日期、自由文本负责人和待办列表筛选。
- 标题/Transcript/Note 搜索、Tag、过滤、Recycle Bin 排除和投影重建。
- 多 Share、默认最小披露、显式 Transcript、密码、错误密码限流、失效、撤销、noindex 和 Voice Session 删除联动。
- Markdown、PDF 和纯文本导出，以及读取当前已保存版本。
- Recording Retention Policy、到期提醒、单独媒体删除、Recycle Bin 恢复、30 天清除和幂等永久删除。
- 中英文界面、浅色/深色、桌面/窄屏、键盘、焦点、WCAG AA 和 reduced-motion。

### 支持性契约与集成测试

- Provider adapter 契约测试通过模拟供应商 HTTP 覆盖成功、认证失败、限流、超时、取消、畸形响应、说话人和时间戳规范化。真实凭证 smoke test 是手动或受控 CI 检查，不进入默认套件。
- LocalMediaStore 契约测试覆盖不透明 key、分块追加、重复 part、原子完成、Range、stat、幂等删除、路径穿越和清理。
- Processing Module 集成测试覆盖状态转换、租约、心跳、CAS 完成、迟到结果、阶段级重试和取消竞争。
- PostgreSQL 集成测试覆盖 workspace 外键、唯一约束、个人 Workspace 所有者约束、跨 Workspace Tag 防护、revision 和 Share/Recycle Bin 查询规则。
- 权限策略测试从资源 interface 证明所有 Workspace 查询同时受资源 ID 和 `workspace_id` 限制，为第二阶段多账号启用前提供回归保护。
- 安全测试覆盖敏感日志擦除、Token 只存哈希、凭证加密、Cookie 属性、CSRF、上传探测和速率限制。
- 备份恢复测试在临时 Compose 环境恢复数据库和媒体并执行完整性检查。

### 测试优先顺序

1. 先建立可运行的完整应用测试夹具和 fake provider，再实现首条初始化到完成 Note 的纵向流程。
2. 每增加失败模式，都优先通过同一高层接缝表达；只有难以稳定触发的租约、CAS、存储或 adapter 情况才添加支持性集成测试。
3. 默认测试套件不访问真实供应商，不依赖开发者本机数据库，也不依赖固定端口或既有媒体文件。
4. 当前仓库是绿地项目，没有可复用的既有测试先例；产品设计中的首版验收条件和本规范的 User Story 是测试行为来源。

## Out of Scope

- 首版多个可登录 User、公开注册、管理员创建第二个 User 或 User 切换。
- Team Workspace 创建、邀请、成员管理、所有权移交和多人内容协作 UI。
- Workspace Member 实际指派通知；schema 只为以后保留关联能力。
- 浏览器录音、实时字幕、流式摘要和会议机器人。
- Zoom、Teams、腾讯会议、日历或第三方文件来源集成。
- 本地语音识别模型；只保留 Transcription Provider 接缝。
- S3-compatible MediaStore；只实现 LocalMediaStore。
- 多节点和水平扩展部署。
- 原生 iOS/Android 应用和浏览器扩展。
- 多份 Note、独立文档库、多人实时编辑和完整版本历史。
- Transcript Segment 拆分和人工时间轴调整。
- 文件夹、项目和跨 Workspace 搜索。
- 自定义 Workspace 角色和细粒度资源级权限。
- 公开 API、外部 API Token、Webhook、Slack 或企业微信通知。
- DOCX 导出、自动备份 UI 和第三方任务系统同步。
- 计费、订阅、Workspace 配额执行和成本结算。
- 企业 OIDC/SAML；身份结构仅保留后续扩展空间。
- 产品遥测默认上报、用户内容分析或搜索引擎索引 Share。

## Further Notes

- 规范使用 `CONTEXT.md` 中的领域词汇。实现和测试名称应使用 Voice Session、Recording、Transcript、Transcript Segment、Speaker、Note、Note Preview、Action Item、Share、Processing Stage、Retention Policy 和 Recycle Bin，不应漂移到 glossary 标记的替代词。
- 必须遵守四项已接受架构决策：从第一天通过 Workspace 归属内容；按能力定义供应商 adapter；持久化异步 Processing Stage；通过不透明 key 的 MediaStore 隔离本地存储。
- 首版优先交付个人用户闭环。多账号和团队能力是后续阶段，不应以提前实现 UI 的方式扩大本规范，但首版必须提供真实 workspace-scoped 数据和授权约束。
- `ready-for-agent` 表示需求、架构边界和主要测试接缝已经确认；实施仍应按纵向用户流程拆分为可独立验证的小批次，而不是一次性构建所有基础设施后再集成。
