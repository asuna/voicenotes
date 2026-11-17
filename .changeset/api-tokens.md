---
'voicenotes': patch
---

zh: 用户设置新增 API Token：可为脚本或外部程序创建专属凭据，创建时选择只读或完全访问、可选有效期；支持一键轮换（旧密钥立即失效）和撤销，密钥只在创建与轮换时显示一次。调用时使用 `Authorization: Bearer <密钥>`，无需 CSRF 头。
en: User settings gain personal API tokens: create credentials for scripts and outside clients with read-only or full access and an optional expiry; rotate them to kill the old secret immediately, or revoke them. The secret is shown once, at creation and rotation. Call with `Authorization: Bearer <secret>` and no CSRF header.
