# 备份与恢复

## 备份（一致时间点）

1. 可选：停止 Worker 以获得严格一致的配对（处理中的任务会由租约恢复）：
   `docker compose stop worker`
2. 导出数据库：`./scripts/backup.sh ./backups`（或直接 `pg_dump`）。
3. 恢复 Worker：`docker compose start worker`

注意：供应商凭证在数据库中以 AES-256-GCM 加密存储 —— 恢复时必须提供
同一组 `VN_CREDENTIAL_MASTER_KEYS`，否则已保存的凭证无法解密（需重新配置）。
备份不含明文凭证、密码或会话 Token。

## 恢复（全新环境）

1. `docker compose up -d postgres`（先不要启动应用）。
2. 创建数据库并导入：`cat db-*.sql | docker compose exec -T postgres psql -U voicenotes voicenotes`
3. 恢复媒体卷：将 `media-*.tar.gz` 解压到媒体卷根目录。
4. 设置相同 `VN_CREDENTIAL_MASTER_KEYS` 后启动全部服务：
   `docker compose up -d`
5. 执行完整性检查：`DATABASE_URL=... MEDIA_ROOT=... pnpm --filter @voicenotes/db exec tsx ../../scripts/integrity-check.mts`

完整性检查覆盖：migration 版本、Workspace 归属（孤儿会话）、Recording 存储
键对应的媒体文件（缺失即报告为可操作问题）、以及带过期租约的处理任务。
