---
'voicenotes': patch
---

zh: 新增 Google 账号登录：登录页在配置后显示「使用 Google 账号登录」，走 OAuth 2.0 授权码 + PKCE 流程。已验证邮箱与现有账号一致时自动绑定；没有匹配账号时仅在公开注册开启时创建用户与个人工作空间。凭据可通过环境变量 `VN_GOOGLE_CLIENT_ID` / `VN_GOOGLE_CLIENT_SECRET` / `VN_GOOGLE_REDIRECT_URI` 提供，也可在「系统管理 → 用户」页保存（存库时用主密钥加密，覆盖环境变量；清除后回落到环境变量）。页面同时显示需要填入 Google 控制台的重定向 URI。
en: Google sign-in is available: once configured, the login page offers "Sign in with Google" using the OAuth 2.0 authorization-code + PKCE flow. A verified address that matches an existing User is linked automatically; an unknown address creates a User and Personal Workspace only while public registration is open. Credentials come from `VN_GOOGLE_CLIENT_ID` / `VN_GOOGLE_CLIENT_SECRET` / `VN_GOOGLE_REDIRECT_URI`, or from the System administration → Users page (encrypted at rest with the credential master keys, overriding the environment until cleared). The page also shows the redirect URI to register in the Google console.
