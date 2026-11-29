---
title: 架构说明
description: REST 默认服务、可选 Web BFF、共享 packages 与部署边界。
---

# 架构

系统默认只部署 REST，前端与其他微服务都经统一网关调用它。业务出现多服务聚合、渠道裁剪或页面编排后，才启用独立 Web BFF；Web 与 REST 始终保持独立镜像、Apollo AppId 和发布周期。

```mermaid
flowchart LR
  Browser[浏览器 / App] --> Gateway[统一网关]
  Internal[内部微服务] --> Gateway
  Gateway -->|可信用户 Header| Rest[REST Service<br/>apps/rest]
  Gateway -.可选.-> Web[Web BFF<br/>apps/web]
  Web -.通过网关调用.-> Gateway

  subgraph RestRuntime[REST Pod]
    Rest --> RestModules[REST 业务 modules]
    RestModules --> Adapters[数据库与外部系统适配器]
  end

  subgraph WebRuntime[Web Pod]
    Web --> WebModules[BFF 聚合与前端 DTO]
    WebModules --> RestClient[TodoRestClient / OrderRestClient]
  end

  PlatformServices[Auth · Audit · Message 微服务] --> Clients[service-clients]
  Packages[config · logger · observability · platform-http · service-clients · contracts] -.-> Web
  Packages -.-> Rest
```

## 请求职责

| 入口        | 调用者                         | 职责                              | 不允许                                   |
| ----------- | ------------------------------ | --------------------------------- | ---------------------------------------- |
| `apps/rest` | 前端、其他微服务、可选 Web BFF | 稳定领域 API、事务、数据访问      | 复杂页面模型和渠道专属编排               |
| `apps/web`  | 启用后服务浏览器、移动端       | 聚合 REST API、前端 DTO、渠道策略 | 直接访问业务数据库或 import REST service |

Web 启用后使用 `restClient.baseUrl` 和 `restClient.timeoutMs`，推荐仍经网关调用 REST。REST 的 5xx 会转换为安全的 502，避免内部错误泄露给前端。

同步 HTTP 身份解析固定为“完整网关身份优先、身份 Header 全部缺失时才使用 Bearer Token 请求 Sirius”。部分或非法网关 Header 会直接拒绝，不允许认证降级。业务统一消费 `AuthenticatedUser`/`@CurrentActor()`，不根据身份来源分支。

## packages 抽离规则

| 包                          | 能力                                               | 可依赖业务应用？ |
| --------------------------- | -------------------------------------------------- | ---------------- |
| `@nova-cbb/config`          | Apollo、顺序覆盖、Zod、动态刷新、最终快照缓存      | 否               |
| `@nova-cbb/logger`          | Pino 配置与全局 LoggerModule                       | 否               |
| `@nova-cbb/observability`   | 可选 OpenTelemetry SDK、OTLP traces/metrics        | 否               |
| `@nova-cbb/platform-http`   | 认证、审计、响应、异常、限流、探针、HTTP bootstrap | 否               |
| `@nova-cbb/service-clients` | Feign 风格 Auth/Audit/Message typed clients        | 否               |
| `@nova-cbb/contracts`       | 跨进程 DTO/事件/消息类型                           | 否               |

只有满足以下条件的代码才进入 package：至少两个应用使用、接口稳定、不包含某个渠道或领域的业务规则。仅 REST 使用的 PostgreSQL、Redis、MinIO 适配器继续留在 `apps/rest/src/infra`。Auth、Audit、Message 是独立微服务，其调用客户端位于 `packages/service-clients`，不属于本地基础设施实现。

## 依赖方向

```mermaid
flowchart TB
  WebModules[apps/web modules] --> Contracts[contracts]
  WebModules --> WebInfra[apps/web infra]
  WebInfra --> RestAPI[REST HTTP API]
  RestModules[apps/rest modules] --> Contracts
  RestModules --> RestInfra[apps/rest infra]
  WebModules --> Clients[service-clients]
  RestModules --> Clients
  WebModules --> Platform[config / logger / observability / platform-http]
  RestModules --> Platform
```

- packages 绝不反向 import `apps/*`。
- web 与 rest 之间只通过网络契约通信。
- 控制器只调用本应用内 service；驱动访问留在 infra/repository。
- 业务模块不得读取 `process.env` 或直接调用 Apollo。
- 跨服务调用必须设置超时并传播 `x-request-id`。
- Web 调 REST 使用版本化 `/service/v1/*` API；前端不得直接访问这些集群内部入口。

## 业务分层策略

分层按复杂度渐进，而不是把所有 CRUD 机械改造成 DDD：

```text
轻量业务：Controller → Service → TypeORM Repository
复杂业务：HTTP Adapter → Application → Domain → Repository Port ← TypeORM Adapter
```

Todo、Article 是轻量参考；Order 是复杂业务参考，包含纯领域模型、幂等、乐观并发和运行时契约。完整开发规范与请求示例见[业务开发与分层示例](./guide/business-development.md)。

## 部署

`deploy/k8s` 的基础清单只部署 `microservices-rest`，并只允许网关所在 namespace 访问 REST Pod。业务需要 BFF 时额外应用 `deploy/k8s/web.optional.yaml`。Web 与 REST 可独立设置副本数、资源、发布节奏和网络策略。

两个镜像使用同一 Dockerfile：

```bash
pnpm docker:build:rest
# 仅启用 BFF 时
pnpm docker:build:web
```

两个 Pod 容器内均可监听 3000；本地同时运行时 `pnpm dev:web` 通过经过 Zod 校验的引导变量 `PORT=3001` 避免冲突。
