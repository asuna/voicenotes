# Google 登录 / Google sign-in

Google 登录是可选的第二种登录方式。密码登录始终可用；未配置时登录页不会显示 Google 按钮。

Google sign-in is an optional second way in. Password login always works; while nothing is configured, the login page hides the Google button.

## 1. 在 Google 控制台创建 OAuth 客户端

1. 打开 <https://console.cloud.google.com/apis/credentials>，选择或新建一个项目。
2. 「创建凭据 → OAuth 客户端 ID」，类型选「Web 应用」。
3. 「已获授权的重定向 URI」填写实例的回调地址：

   ```
   https://notes.example.com/api/auth/google/callback
   ```

   本地开发用 `http://localhost:3000/api/auth/google/callback`。

   一定要与部署实际使用的地址完全一致（协议、域名、端口、路径）。不确定时，管理员页面的「授权重定向 URI」字段显示的就是当前生效值，可一键复制。
4. 记下 Client ID 与 Client secret。

同一个客户端可以同时登记生产与本地两个回调地址，按需使用。

## 2. 提供凭据

两种方式，任选其一或组合：

**环境变量（部署默认值）**

```bash
VN_GOOGLE_CLIENT_ID=000000000000-abcdef.apps.googleusercontent.com
VN_GOOGLE_CLIENT_SECRET=...
# 反向代理改写了对外地址时才需要；留空时按请求推导
VN_GOOGLE_REDIRECT_URI=https://notes.example.com/api/auth/google/callback
```

`docker compose` 已经把这三个变量透传给 API 容器（见 `.env.example`）。

不设置 `VN_GOOGLE_REDIRECT_URI` 时，回调地址按**浏览器实际访问的来源**推导：Web 代理与 SSR 会把用户输入的域名和协议放进 `x-forwarded-host` / `x-forwarded-proto` 传给 API，因此回调是 `https://你的域名/api/auth/google/callback`，而不是内部服务地址（`api:8080`）。前面还有一层反向代理（如 Caddy 或 nginx）时，它设置的同名头会被优先采用。

想固定地址时显式设置 `VN_GOOGLE_REDIRECT_URI`。即便 Host 头被伪造也不会泄漏令牌：Google 只把授权码送到为该客户端登记过的回调地址。

**系统管理页面**

「系统管理 → 用户」页底部的「Google 登录」面板：填入 Client ID / Client secret，勾选启用，保存。

- 保存的值会覆盖同名的环境变量；清空该面板后回落到环境变量。
- Client secret 使用 `VN_CREDENTIAL_MASTER_KEYS` 加密后存入数据库，之后只能替换或清除，不会再显示。
- 切换 master key 后若旧密钥无法解密，该 secret 视为未设置，登录页按未配置处理，不会让整个实例不可用。

## 3. 登录行为

| 情况 | 结果 |
| --- | --- |
| Google `sub` 已绑定过 | 直接登录该用户 |
| 邮箱已验证，且与现有用户的邮箱一致 | 绑定到该用户并登录 |
| 邮箱已验证，但没有对应用户 | 公开注册开启时创建用户 + 个人工作空间；关闭时拒绝并提示 |
| 邮箱未经 Google 验证 | 拒绝 |
| 用户已被停用 | 拒绝 |

身份以 Google 的 `sub`（稳定账号 ID）为键存库，`auth_identities.identifier` 保存该值，`secret_hash` 为 `NULL`——因此只通过 Google 创建的账号没有密码身份，管理员可在页面上为其重置密码（会写入密码身份）。

失败时浏览器回到 `/login?error=google_<原因>`，由登录页显示对应文案：

- `google_not_configured`：未配置凭据
- `google_state_invalid`：state/PKCE 校验失败或流程过期（10 分钟）
- `google_exchange_failed`：授权码交换失败、用户取消授权
- `google_email_unverified`：邮箱未验证
- `google_registration_disabled`：无账号且公开注册关闭
- `google_account_disabled`：账号已停用

## 4. 安全设计

- 授权码 + PKCE（S256），`state` 与 `code_verifier` 存在 HttpOnly cookie 中，路径限定 `/api/auth/google`，10 分钟过期；回调后立即清除。
- 不解析 `id_token`：用刚换到的 access token 调 Google 的 userinfo 端点，避免引入 JWT 校验依赖。
- 回调是 GET，且由跨站重定向触发，因此不参与 CSRF 双提交校验；它唯一的状态变化是写入会话。
- 只接受 Google 已验证的邮箱做账号绑定/创建，防止用未验证地址接管他人账号。
- 管理 API 只报告 secret 是否存在，从不返回其内容。
