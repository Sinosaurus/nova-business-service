# PostgreSQL 适配器

本目录是 REST 应用的 PostgreSQL 组合边界，负责 TypeORM 连接、readiness contributor、独立 migration DataSource 和版本化 migration。

## 生产发布约束

1. database 必须先由 DBA/IaC 创建；应用账号通常不应拥有 `CREATE DATABASE` 权限。
2. 发布 Job 使用 `MIGRATION_DATABASE_URL` 单次运行 migration。
3. migration 成功后再滚动发布应用 Pod。
4. Pod 内 `migrationsRun=false`，避免多个副本并发改 schema。
5. 生产 `synchronize=false`；非生产当前允许 synchronize 以方便示例，本地需要更接近生产时也应使用 migration。

运行时连接配置来自 Apollo `database` section；独立 migration CLI 不启动 Nest/Apollo，凭据通过发布系统注入：

```bash
MIGRATION_DATABASE_URL='postgresql://user:password@host:5432/database' pnpm migration:run
pnpm migration:show
```

`MIGRATION_DATABASE_SSL=true` 时默认校验证书。只有受控环境确有私有证书链问题时才设置 `MIGRATION_DATABASE_SSL_REJECT_UNAUTHORIZED=false`，并记录风险。

新增 Entity 后必须生成并审查 migration，禁止手写不可逆的破坏性变更直接上线。真实基础设施测试说明见[基础设施模块指南](../../../../../docs/guide/infra-modules.md)。
