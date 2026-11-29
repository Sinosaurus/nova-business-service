---
title: 基础设施模块详解
description: REST infra 目录下数据库、Redis、MinIO 模块的具体作用。
---

# 基础设施模块（infra）

路径：`apps/rest/src/infra/`。Web 层不得直接导入这些基础设施模块。

基础设施层提供 REST 独占的**外部资源适配器**，业务模块按需使用。可选模块遵循统一模式：`enabled ? createClient() : null`。

## 目录结构

```text
infra/
  database/   # PostgreSQL + TypeORM
  redis/      # Redis（单机/集群）
  minio/      # MinIO 对象存储
```

## database/ — PostgreSQL + TypeORM

文件：`database.module.ts`

| 项         | 说明                                                |
| ---------- | --------------------------------------------------- |
| 提供 token | `TypeOrmModule.forRootAsync`（TypeORM 官方连接）    |
| 配置来源   | `AppConfigService.current.database`                 |
| 关键配置   | Apollo：`url`、`ssl`、`poolMax`；运行策略由环境决定 |
| 生命周期   | TypeORM 自动管理连接池                              |

- `autoLoadEntities: true`：业务模块注册的实体自动加载。
- `synchronize` 由经过校验的 `NODE_ENV` 决定，仅在非生产环境开启；它不是 Apollo 动态配置项。
- `migrationsRun` 固定为 `false`，应用 Pod 在任何环境都不自动执行 migration。
- 生产迁移使用独立 `DataSource` 与 Kubernetes Job，在滚动发布前只执行一次。
- migration 使用单独数据库凭据，应用运行账号不应拥有 DDL 权限。
- PostgreSQL database 必须由 DBA/IaC 在首次发布前创建；应用 Pod 不持有 `CREATEDB` 权限，也不会自动建库。

业务模块使用：

```ts
@Module({
  imports: [TypeOrmModule.forFeature([ArticleEntity])],
  providers: [ArticlesService],
})
export class ArticlesModule {}
```

## redis/ — Redis 客户端

文件：`redis.module.ts`

| 项         | 说明                             |
| ---------- | -------------------------------- |
| 提供 token | `REDIS`（Symbol）                |
| 配置来源   | `AppConfigService.current.redis` |
| 导出类型   | `RedisClient = Redis \| Cluster` |

`redis.enabled` 默认为 `true`，支持两种连接模式（`redis.mode`）：

- **cluster**（默认）：`new Cluster(nodes, options)`，直接消费 Apollo YAML 的 `{ host, port }[]`。
- **single**：仅在显式设置 `mode: single` 时使用 `new Redis(redis.url, options)`。

旧 properties namespace 的 `host:port,host:port` 字符串仍可在滚动升级期解析；新 YAML 配置必须使用原生对象数组。集群认证与加密使用 `redis.username`、`redis.password`、`redis.tls`，会进入每个节点的连接选项。模式、节点和凭据属于启动期连接参数，Apollo 更新后需滚动重启。

公共选项：`maxRetriesPerRequest: 2`、`enableReadyCheck: true`。

生命周期：

- `RedisLifecycle` 监听 `error` 事件并记录日志，避免未捕获异常导致进程崩溃。
- `onApplicationShutdown()` 调用 `quit()` 优雅关闭。

业务模块使用：

```ts
constructor(@Inject(REDIS) private readonly redis: RedisClient | null) {}

async cacheSomething() {
  if (!this.redis) return; // 未启用时注入为 null
  await this.redis.set('key', 'value', 'EX', 300);
}
```

## minio/ — 对象存储

文件：`minio.module.ts`

| 项         | 说明                             |
| ---------- | -------------------------------- |
| 提供 token | `MINIO`（Symbol）                |
| 配置来源   | `AppConfigService.current.minio` |
| 导出类型   | `Client \| null`（minio SDK）    |

封装 `minio` SDK 的 `Client`，支持 `endpoint`、`port`、`useSsl`、`accessKey`、`secretKey`、`bucket` 配置。

Auth、Audit、Message 均为独立微服务，不放在 `apps/rest/src/infra`。它们的 Feign 风格客户端位于 `packages/service-clients`，详见[服务调用示例](../service-communication-demo.md)。Neo4j 已从运行时、依赖、配置和本地 compose 中移除。

## 新增基础设施的标准流程

1. 在 `config/application-config.ts` 的 Zod schema 中新增配置段。
2. 在 `docs/apollo-application.properties` 中添加对应属性。
3. 创建 `infra/<name>/<name>.module.ts`。
4. 使用 `useFactory + AppConfigService`，遵循 `enabled ? create : null` 模式。
5. 实现 `OnApplicationShutdown` 清理连接（如有）。
6. 显式导出 Symbol token，并由使用方模块显式 `imports`；配置和日志之外禁止新增 `@Global()`。
7. 在对应应用的 `app.module.ts` imports 中添加模块，并补充 readiness contributor。
