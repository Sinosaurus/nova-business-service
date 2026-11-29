# Microservices

面向企业内部服务的 NestJS monorepo。`rest` 是默认且可独立部署的业务 API，同时服务前端与其他微服务；`web` 是业务复杂后按需启用的可选 BFF，并通过 HTTP 调用 `rest`。

## 架构边界

```mermaid
flowchart LR
  Frontend[前端] --> Gateway[统一网关]
  Service[其他微服务] --> Gateway
  Gateway --> Rest[apps/rest<br/>默认 REST Pod]
  Gateway -.复杂页面按需.-> Web[apps/web<br/>可选 BFF Pod]
  Web -.-> Gateway
  Rest --> Infra[(PostgreSQL / Redis / MinIO)]
  Web --> PlatformServices[Auth / Audit 微服务]
  Rest --> PlatformServices
  Rest --> Message[Message 微服务]
  Config[packages/config] -.-> Web
  Config -.-> Rest
  Logger[packages/logger] -.-> Web
  Logger -.-> Rest
  Observability[packages/observability] -.-> Web
  Observability -.-> Rest
  Http[packages/platform-http] -.-> Web
  Http -.-> Rest
```

- `apps/rest`：保留 REST 业务 module 和仅 REST 使用的基础设施适配器。
- `apps/web`：可选 BFF 示例；只保留前端聚合、裁剪、编排，不连接业务数据库。
- `packages/config`：Apollo YAML/properties/JSON、多 namespace 覆盖、校验、刷新和缓存。
- `packages/logger`：统一结构化日志、请求 ID、日志级别、脱敏和 HTTP 自动日志。
- `packages/observability`：可选 OpenTelemetry 精选插桩、OTLP traces/metrics 与关闭 flush。
- `packages/platform-http`：认证、审计、统一响应/异常、限流、健康检查和 HTTP 引导。
- `packages/service-clients`：Feign 风格的 Auth/Audit/Message 强类型远程客户端与统一传输层。
- `packages/contracts`：跨进程 REST/消息契约；禁止共享可执行业务 service。

业务示例分为两档：Todo/Article 展示轻量 CRUD 与分页；Order 展示 Application/Domain/Repository Port、幂等键、状态机和乐观并发。Web 只通过 typed client 调用 REST，不复制 Order 规则。

代码附近的维护说明可直接从以下入口进入：[REST 应用](apps/rest/README.md)、[Web BFF](apps/web/README.md)、[配置包](packages/config/README.md)、[契约包](packages/contracts/README.md)、[日志包](packages/logger/README.md)、[可观测性包](packages/observability/README.md)、[HTTP 平台包](packages/platform-http/README.md)和[服务客户端包](packages/service-clients/README.md)。每个业务模块与基础设施适配器目录也提供就近 README。

## 快速开始

要求 Node.js 22.22.3+（或受支持的更高 LTS）、Corepack、pnpm 10。PostgreSQL 与 Redis 模块默认启用；Docker Compose 提供 PostgreSQL 和与默认客户端兼容的单节点开发 Redis Cluster，启动后默认只需运行 REST：

```bash
corepack enable
pnpm install
docker compose up -d postgres redis minio

# terminal 1: REST，默认 http://localhost:3000/api
pnpm dev:rest

# 可选：业务出现前端聚合需求后再启动 Web BFF
pnpm dev:web
```

前端和其他微服务默认经网关调用 REST；本地可直接访问 `http://localhost:3000/api`。完整网关用户 Header 会直接建立身份；全部身份 Header 缺失时，Bearer Token 会交给 Sirius 解析。可选 Web 的本地开发默认下游为 `http://localhost:3000/api`，自身监听 `http://localhost:3001/api`；生产下游地址必须配置为统一网关路由。

## 常用命令

| 命令                        | 用途                                           |
| --------------------------- | ---------------------------------------------- |
| `pnpm dev:rest`             | 启动 REST 服务                                 |
| `pnpm dev:web`              | 在 3001 端口启动 Web BFF                       |
| `pnpm check`                | 格式、lint、类型、单测和构建完整门禁           |
| `pnpm test:coverage`        | 核心可执行逻辑覆盖率门禁                       |
| `pnpm test:integration`     | 真实 PostgreSQL/Redis 基础设施集成测试         |
| `pnpm test:e2e`             | 应用级 E2E                                     |
| `pnpm openapi:generate`     | 生成 `openapi.rest.json` 与 `openapi.web.json` |
| `pnpm docker:build:rest`    | 构建 REST 镜像                                 |
| `pnpm docker:build:web`     | 构建 Web 镜像                                  |
| `pnpm docs:dev`             | 启动文档站                                     |
| `pnpm docs:code`            | 离线生成 REST/Web 代码与依赖文档               |
| `pnpm docs:code:serve:rest` | 本地浏览 REST 依赖图（127.0.0.1:8081）         |
| `pnpm docs:code:serve:web`  | 本地浏览 Web 依赖图（127.0.0.1:8082）          |
| `pnpm k8s:check`            | Kubernetes YAML 与生产安全基线自测             |

## Apollo 部署

生产环境默认只创建 REST AppId。启用 Web/BFF 后再创建独立 Web AppId，避免端口、应用名、CORS 与 BFF 下游地址互相污染：

```bash
# rest Pod
export APOLLO_APP_ID=microservices-rest
export APOLLO_NAMESPACES=common-infrastructure.yml,common-platform-services.yml,microservices-rest.yml

# 可选 web Pod
export APOLLO_APP_ID=microservices-web
export APOLLO_NAMESPACES=common-platform-services.yml,microservices-web.yml
```

项目不加载 `.env` 文件：只有 Apollo 引导参数由进程环境/Kubernetes ConfigMap 与 Secret 注入，PG、Redis 等应用配置来自 Apollo YAML。Web 不关联包含 PG/Redis/MinIO 凭据的公共基础设施 namespace；如确有跨应用公共 HTTP 配置，应建立不含基础设施密钥的独立 namespace。

模板见[公共基础设施](docs/apollo-common-infrastructure.yml)、[公共平台服务](docs/apollo-common-platform-services.yml)、[REST 配置](docs/apollo-rest.yml)、[Web 配置](docs/apollo-web.yml)和[完整配置指南](docs/configuration.md)。生产首次发布必须先由 DBA/IaC 创建 database，详见[生产落地待办](docs/todo.md)。

## 开发规则

- REST 业务只放在 `apps/rest/src/modules/<domain>`。
- 启用 Web 后，前端编排只放在 `apps/web/src/modules/<domain>`。
- Web 不得 import REST module/service/entity，也不得直接连接 REST 的数据库。
- 只有被两个及以上应用稳定复用、且不含具体业务规则的代码才进入 `packages`。
- 测试放在被测代码附近的 `__tests__`，单测命名 `*.spec.ts`，E2E 命名 `*.e2e-spec.ts`。

进一步阅读：[架构说明](docs/architecture.md)、[业务开发与分层示例](docs/guide/business-development.md)、[服务调用示例](docs/service-communication-demo.md)、[模块总览](docs/guide/modules-overview.md)、[共享平台能力](docs/guide/common-module.md)、[业务模块指南](docs/guide/business-modules.md)。

## 内网离线依赖图

项目不再集成需要访问 Nest Devtools UI 的 `DevtoolsModule`。使用 `pnpm docs:code` 可在 `.compodoc/rest` 和 `.compodoc/web` 生成完整静态 HTML；双击对应目录的 `index.html`，或通过上表的 serve 命令在本机浏览模块、Controller、Provider、路由和依赖关系。生成过程和浏览过程均不访问外网，但首次在内网安装前需要把锁文件中的 Compodoc 包及传递依赖同步到公司 npm 制品库。
