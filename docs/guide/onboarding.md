---
title: 接入配置流程
description: 从环境准备到 Apollo 接入、Redis 集群、数据库配置的完整接入指南。
---

# 接入配置流程

本文档描述一个新环境（开发/测试/生产）从零接入本框架的完整流程。

## 一、环境准备

| 依赖       | 版本要求   | 说明                       |
| ---------- | ---------- | -------------------------- |
| Node.js    | >= 22.22.3 | 建议使用受支持的 22/24 LTS |
| pnpm       | >= 10.0    | 通过 Corepack 启用         |
| Docker     | 任意       | 本地基础设施               |
| PostgreSQL | 17+        | 主数据库                   |
| Redis      | 5+         | 默认集群模式               |

```bash
corepack enable
node -v    # 确认 >= 22.22.3
pnpm -v    # 确认 >= 10
```

## 二、首次启动

```bash
# 1. 安装依赖（store 保存在项目本地 .pnpm-store，无软链）
pnpm install

# 2. 启动基础设施（PostgreSQL、单节点开发集群 Redis、MinIO）
docker compose up -d postgres redis minio

# 3. 启动 REST；Web BFF 按业务需要再启动
pnpm dev:rest
# 可选，另开终端
pnpm dev:web
```

启动后：

- REST：<http://localhost:3000/api>；Swagger：<http://localhost:3000/docs>
- Web BFF：<http://localhost:3001/api>；Swagger：<http://localhost:3001/docs>
- 文档站：`pnpm docs:dev` → <http://localhost:5173>

开发模式下通过请求头模拟身份：

```bash
curl -H 'x-user-id: user-001' -H 'x-user-name: Alice' -H 'x-user-roles: admin' \
  http://localhost:3001/api/todos
```

## 三、Apollo 配置中心接入

### 3.1 Bootstrap 环境变量

项目不加载 `.env` 文件。Apollo 地址、AppId、namespace 和访问密钥属于进程启动前的最小引导信息，本地使用当前 shell 的 `export`，Kubernetes 使用 ConfigMap/Secret 注入。PostgreSQL、Redis 等应用配置只能来自 Apollo YAML：

```bash
export APOLLO_ENABLED=true
export APOLLO_CONFIG_URL=http://apollo-configservice:8080
export APOLLO_APP_ID=microservices-rest
export APOLLO_CLUSTER=default
export APOLLO_NAMESPACES=common-infrastructure.yml,common-platform-services.yml,microservices-rest.yml
export APOLLO_ACCESS_KEY='你的签名密钥'
export APOLLO_CACHE_DIR=./.apollo-cache
export APOLLO_REFRESH_INTERVAL_MS=60000
export APOLLO_STARTUP_STRATEGY=cache-fallback
```

可观测平台具备 OTLP Collector 后再开启：

```bash
export OTEL_ENABLED=true
export OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector.observability.svc:4318
export OTEL_TRACE_SAMPLE_RATIO=0.1
```

完整配置与日志上下文见[可观测性与日志上下文](/guide/observability)。没有 Collector 的离线环境保持
`OTEL_ENABLED=false`，不会创建 Exporter 或后台任务。

Web Pod 使用独立的 `APOLLO_APP_ID=microservices-web` 和 `APOLLO_NAMESPACES=common-platform-services.yml,microservices-web.yml`，不读取包含基础设施凭据的公共 namespace。

### 3.2 导入 Apollo 模板

优先使用 [REST YAML](../apollo-rest.yml) 与 [Web YAML](../apollo-web.yml) 创建两个私有 namespace；属性键与代码中的 `config.current.*` 一一对应：

```text
database.url              → config.current.database.url
redis.mode                → config.current.redis.mode
auth.timeoutMs            → config.current.auth.timeoutMs
message.enabled           → config.current.message.enabled
```

### 3.3 启动策略选择

| 环境      | 建议策略         | 原因                             |
| --------- | ---------------- | -------------------------------- |
| 本地开发  | `cache-fallback` | Apollo 不可达时用快照/默认值启动 |
| 测试/生产 | `fail-fast`      | 保证所有实例配置一致             |

生产环境强制 `APOLLO_ENABLED=true`，并拒绝 `local-fallback`。合法的 `cache-fallback` 只能恢复由 Apollo 生成且身份、版本、完整性和时效均通过校验的快照。

### 3.4 配置刷新

- 服务按 `APOLLO_REFRESH_INTERVAL_MS` 周期轮询。
- 功能标志、业务限制、超时等配置**实时生效**（新读取即见新值）。
- 数据库 URL、Redis 连接等配置**需要重启服务**。
- 更新 Apollo 后配合 Kubernetes 滚动发布。

## 四、数据库接入

`database.enabled` 默认是 `true`，REST 启动即连接 Apollo YAML 中的 PostgreSQL。PostgreSQL 实例、目标 database、运行账号和 migration 账号必须由 DBA/IaC 在首次发布前创建；应用运行账号不应拥有 `CREATEDB` 或 DDL 权限。框架不会在启动时自动创建 database，具体交付项见[生产落地待办](/todo)。

### 4.1 首次环境初始化（database 预创建）

由数据库平台或发布流水线以管理员身份执行幂等的环境初始化，至少完成：

1. 创建目标 database 与 owner。
2. 创建低权限运行账号和独立 migration 账号。
3. migration 账号拥有目标 schema DDL 权限；运行账号只拥有业务 DML 权限。
4. 将运行连接配置发布到 Apollo `common_pg`，将 migration 凭据注入一次性发布 Job 的 Secret。
5. 顺序执行“预创建 database → migration Job → REST Deployment”。

不要把管理员账号或 `CREATE DATABASE` 逻辑放入应用 Pod。各数据库平台的 SQL、Terraform 或 DBA 工单格式不同，因此仓库只定义交付契约，不内置高权限建库脚本。

### 4.2 本地开发（schema 自动同步）

非生产环境 `synchronize=true`，实体变更自动同步表结构。**仅限开发**。

### 4.3 生产环境（迁移模式）

生产环境 `synchronize=false`、应用 Pod 的 `migrationsRun=false`。迁移由发布阶段的单次 Job 执行，避免多个 Pod 并发修改 Schema：

```bash
# 生成迁移
MIGRATION_DATABASE_URL=postgresql://migration_user:secret@localhost:5432/app \
  pnpm migration:generate -- src/infra/database/migrations/ChangeName

# 运行迁移
MIGRATION_DATABASE_URL=postgresql://migration_user:secret@localhost:5432/app \
  pnpm migration:run
```

生产发布使用 `deploy/k8s/migration-job.yaml`，并通过独立 Secret `microservices-rest-migration` 注入 `MIGRATION_DATABASE_URL`。迁移凭据只属于发布 Job，不得注入 REST/Web 应用 Pod。

## 五、Redis 接入（默认集群）

### 5.1 集群模式（默认）

```yaml
common_redis:
  enabled: true
  mode: cluster
  nodes:
    - host: redis-node-0.internal
      port: 6379
    - host: redis-node-1.internal
      port: 6379
    - host: redis-node-2.internal
      port: 6379
```

`nodes` 是 Apollo YAML 原生对象数组，至少提供一个节点；客户端会从集群拓扑发现其余节点。生产环境应提供多个 master/replica，Docker Compose 的单节点集群只用于本地开发。

### 5.2 明确的单机兼容模式

```yaml
redis:
  enabled: true
  mode: single
  url: redis://localhost:6379
```

要点：

- `database.enabled`、`redis.enabled` 默认都是 `true`；REST 会默认接入两者。
- 新 YAML 必须使用 `{ host, port }[]`；`host:port,host:port` 字符串只兼容旧 properties namespace。
- 生产集群按平台要求配置 `username`、`password`、`tls`；密钥必须走公司受控发布流程。
- 集群模式支持部分节点故障自动转移。
- 模式切换（single ↔ cluster）需要重启服务。

### 5.3 业务使用

```ts
import { REDIS } from '../infra/redis/redis.module';

@Injectable()
export class MyService {
  constructor(@Inject(REDIS) private readonly redis: RedisClient | null) {}

  async getCached(key: string) {
    if (!this.redis) return null; // 未启用时优雅降级
    return this.redis.get(key);
  }
}
```

## 六、新增业务模块的接入配置

1. 创建 `modules/<domain>/` 目录及文件：简单 CRUD 参考 articles，状态机/幂等/并发业务参考 [Order 分层示例](/guide/business-development)。
2. 在 `app.module.ts` 的 `imports` 中注册模块。
3. 如模块使用新基础设施，按 [基础设施模块详解](/guide/infra-modules) 的流程新增并配置。
4. 如模块需要配置项，在 `application-config.ts` 的 Zod schema 与 Apollo 属性模板中补充。
5. 跨服务 DTO 在 `packages/contracts` 中定义；远程调用封装到 `packages/service-clients` typed client。

## 七、身份解析配置

### 7.1 网关用户身份（生产与本地一致）

```properties
auth.gatewayHeaders.userId=x-user-id
auth.gatewayHeaders.username=x-user-name
auth.gatewayHeaders.roles=x-user-roles
auth.gatewayHeaders.tenantId=x-tenant-id
auth.gatewayHeaders.organizationId=x-organization-id
auth.gatewayHeaders.actorType=x-actor-type
```

生产环境由网关清理调用方伪造 Header 后注入真实用户信息；本地可使用相同 Header 模拟。只要网关身份完整，REST 不会重复请求 Sirius。

### 7.2 Sirius Token 回退

```properties
auth.baseUrl=http://auth-service
auth.verifyPath=/api/internal/v1/auth/verify
auth.timeoutMs=3000
```

所有网关身份 Header 都缺失且请求携带 `Authorization: Bearer <token>` 时，公共解析器才会调用 Sirius 并把返回用户写入请求上下文。部分或非法网关身份会直接返回 401，不允许回退。异步任务可显式调用 `IdentityResolver.resolveFromToken()`。

完整流程、安全边界和异步示例见[统一身份解析](/guide/identity-resolution)。`auth.mode` 已废弃，迁移期旧值会被兼容读取并丢弃。

## 离线查看模块依赖

内网环境不使用 `@nestjs/devtools-integration`。仓库通过 Compodoc 分别生成 REST 和可选 Web 的静态依赖文档：

```bash
pnpm docs:code
```

生成结果位于 `.compodoc/rest` 和 `.compodoc/web`，不会提交到 Git。需要本地 HTTP 浏览时执行：

```bash
pnpm docs:code:serve:rest # http://127.0.0.1:8081
pnpm docs:code:serve:web  # http://127.0.0.1:8082
```

Compodoc 会展示模块、Controller、Provider、路由和依赖图；架构是否合规则仍以 `node scripts/check-architecture.mjs` 的 CI 门禁结果为准。离线安装前，平台团队必须将 `pnpm-lock.yaml` 对应包同步到公司 npm 制品库。

## 八、质量门禁

提交代码前必须通过：

```bash
pnpm check
pnpm test:coverage
pnpm test:e2e
pnpm k8s:check
pnpm docs:build
pnpm docs:code
```

包含：格式、lint、类型、单元/契约/覆盖率、E2E、架构与 Kubernetes 边界、VitePress/Compodoc
文档和构建检查。真实 PostgreSQL/Redis integration 与生产镜像构建由 CI 执行。

Git 提交/推送时 lefthook 自动触发格式与 lint 检查。

## 九、常见问题

| 问题                                          | 排查                                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm install` 报 peer dependency/engine 错误 | 检查 Node 版本满足根 `package.json` 的 engines 约束                                |
| PostgreSQL database 不存在                    | 先完成 DBA/IaC 建库与账号授权，再执行 migration；应用 Pod 不负责创建 database      |
| 启动后数据库表未创建                          | 确认 database 已存在、`database.url` 正确；开发环境确认 `synchronize` 生效         |
| Redis 集群连接失败                            | 确认 `redis.mode: cluster` 且 `redis.nodes` 是非空 `{ host, port }[]`              |
| Apollo 启动失败                               | 确认 `APOLLO_ENABLED=true`、`APOLLO_CONFIG_URL` 可达；`fail-fast` 模式无缓存会中止 |
| Swagger 无法访问                              | Swagger 仅在非生产环境挂载                                                         |
