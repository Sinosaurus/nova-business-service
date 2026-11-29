---
title: 业务开发与分层示例
description: 从轻量 CRUD 到领域模型、幂等与乐观并发的 NestJS 企业业务开发规范。
---

# 业务开发与分层示例

代码分层和部署拆分是两个独立决策。本项目默认只部署 REST，核心业务和数据所有权也只在 REST；Web 是业务复杂后按需启用的独立 BFF，通过稳定 HTTP 契约调用 REST。

```mermaid
flowchart LR
  Frontend[前端] --> Gateway[统一网关]
  ServiceCaller[其他微服务] --> Gateway
  Gateway --> RestController[REST Controller]
  Gateway -.启用 BFF 后.-> WebController[Web Controller]
  WebController -.-> WebService[Web BFF Service]
  WebService -.-> TypedClient[Typed REST Client]
  TypedClient -.-> Gateway
  RestController --> Application[Application / Use Case]
  Application --> Domain[Domain]
  Application --> RepositoryPort[Repository Port]
  RepositoryAdapter[TypeORM Adapter] --> RepositoryPort
  RepositoryAdapter --> PostgreSQL[(PostgreSQL)]
```

## 选择轻量还是完整分层

| 场景                         | 推荐结构                                                      | 仓库示例              |
| ---------------------------- | ------------------------------------------------------------- | --------------------- |
| 单表 CRUD、没有状态规则      | Controller → Service → TypeORM Repository                     | `todos`               |
| CRUD + 分页、搜索、过滤      | Controller → Service → TypeORM Query                          | `articles`            |
| 状态机、并发、幂等、多个入口 | Interfaces → Application → Domain → Repository Port → Adapter | `orders`              |
| 前端聚合或模型转换           | Web Controller → Web Service → Typed REST Client              | Web `todos`、`orders` |

出现以下任一条件时，不要继续堆积普通 `XxxService`，应升级到完整分层：

- 有必须始终成立的业务不变量或状态机。
- 同一用例会被 HTTP、消息、任务等多个入口复用。
- 存在事务、幂等、乐观并发、补偿或者领域事件。
- 一个用例需要编排多个仓储或外部服务。

## 示例一：Todo 轻量 CRUD

Todo 用于展示最小可维护结构：Controller 只处理 HTTP，Service 负责用例和审计字段，TypeORM Repository 负责持久化。

```text
apps/rest/src/modules/todos
├── __tests__/todos.service.spec.ts
├── dto
├── todo.entity.ts
├── todos.controller.ts
├── todos.service.ts
└── todos.module.ts
```

通过面向微服务的 REST 入口创建：

```bash
curl -X POST http://localhost:3000/api/service/v1/todos \
  -H 'Authorization: Bearer <sirius-token>' \
  -H 'Content-Type: application/json' \
  -d '{"title":"补齐上线检查清单"}'
```

前端通过 Web BFF 访问同一业务能力：

```bash
curl http://localhost:3001/api/todos \
  -H 'Authorization: Bearer <sirius-token>' \
  -H 'x-request-id: demo-todo-1'
```

Web 不 import `TodosService` 或 `TodoEntity`，而是由 `TodoRestClient` 校验运行时响应契约后调用 REST。

## 示例二：Article 分页过滤

Article 展示稍复杂但仍适合普通 Service 的查询：分页上限 100、关键词搜索和发布状态组合过滤。

```bash
curl 'http://localhost:3000/api/articles?page=2&limit=20&keyword=Nest&published=true' \
  -H 'Authorization: Bearer <sirius-token>'
```

响应中的分页数据位于统一响应的 `data`：

```json
{
  "code": 200,
  "message": "success",
  "data": {
    "items": [],
    "total": 0,
    "page": 2,
    "limit": 20,
    "totalPages": 0
  }
}
```

DTO 使用 `PaginationDto` 限制页码和每页数量；Service 仍需提供安全默认值，避免绕过 HTTP 入口调用时出现无界查询。

## 示例三：Order 复杂领域

Order 是复杂业务的标准参考实现：

```text
apps/rest/src/modules/orders
├── application
│   ├── __tests__
│   └── orders.application.ts
├── domain
│   ├── __tests__
│   ├── order.ts
│   ├── order.errors.ts
│   └── order.repository.ts
├── infrastructure
│   ├── order.entity.ts
│   └── typeorm-order.repository.ts
├── interfaces/http
│   ├── __tests__
│   ├── dto
│   ├── idempotency-key.pipe.ts
│   └── orders.controller.ts
├── orders.tokens.ts
└── orders.module.ts
```

职责边界：

- `domain` 是纯 TypeScript，不依赖 NestJS、TypeORM、HTTP 或 Apollo。
- `application` 编排下单、查询、确认、取消用例，依赖 Repository 接口而非 TypeORM。
- `infrastructure` 将领域快照映射到 PostgreSQL，并通过 compare-and-set 实现乐观并发。
- `interfaces/http` 负责 DTO、Header、Sirius Principal 和领域错误到 HTTP 状态的映射。
- `packages/contracts` 使用 Zod 定义跨进程输入/输出，禁止导出 Entity 和内部指纹。

### 幂等下单

```bash
curl -X POST http://localhost:3000/api/service/v1/orders \
  -H 'Authorization: Bearer <sirius-token>' \
  -H 'Idempotency-Key: checkout-20260825-0001' \
  -H 'Content-Type: application/json' \
  -d '{
    "customerId":"customer-1",
    "lines":[
      {"sku":"SKU-001","quantity":2,"unitPriceCents":1299}
    ]
  }'
```

首次调用返回 `replayed: false`；相同 Key 和相同请求再次调用返回原订单且 `replayed: true`。相同 Key 搭配不同请求返回 `409`。数据库唯一约束处理并发插入竞争，因此幂等不是只靠“先查再写”。

金额统一使用整数分，避免浮点误差；Order 聚合拒绝空明细、重复 SKU、越界数量和非安全整数总额。

### 乐观并发确认

先读取订单获得 `version`，再提交期望版本：

```bash
curl -X POST http://localhost:3000/api/service/v1/orders/<order-id>/confirm \
  -H 'Authorization: Bearer <sirius-token>' \
  -H 'Content-Type: application/json' \
  -d '{"expectedVersion":1}'
```

确认成功后版本变为 2；并发请求继续使用版本 1 会得到 `409`，调用方应重新读取后决定是否重试，不能自动重放状态变更。

取消只允许从 `pending` 状态执行并要求原因：

```bash
curl -X POST http://localhost:3000/api/service/v1/orders/<order-id>/cancel \
  -H 'Authorization: Bearer <sirius-token>' \
  -H 'Content-Type: application/json' \
  -d '{"expectedVersion":1,"reason":"客户主动取消"}'
```

业务状态冲突返回 `422`，版本或幂等冲突返回 `409`，不存在返回 `404`。统一异常层会生成安全错误响应和 `errorId`。

### 可选 Web BFF 调用

默认前端经网关直接调用 REST。需要页面聚合后，前端才改为调用 `http://localhost:3001/api/orders`，Web 的 `OrderRestClient` 会：

- 透传 `Authorization`、`x-request-id`、W3C trace 和 `Idempotency-Key`。
- 使用 Zod 校验 REST 返回，拒绝未知字段和内部持久化信息泄漏。
- 将 REST 5xx、网络错误或非法响应转换为安全的 502。
- 不访问 PostgreSQL，也不复制 Order 状态机。

## 统一身份边界

本框架只做统一认证接入，不预置本地 RBAC/ABAC：

- 生产与本地都优先消费完整网关用户 Header；生产网关必须先删除调用方伪造的同名 Header。
- 所有身份 Header 都缺失时，公共解析器才把 bearer token 交给 Sirius。
- 部分、重复或非法 Header 直接返回 401，不自动降级。
- 业务通过 `@CurrentActor()`（兼容 `@CurrentUser()`）消费统一身份，不关心解析来源。
- 异步任务使用 `IdentityResolver.resolveFromToken()`，定时任务使用显式 System Actor。
- 若未来某个领域需要权限，应在该业务模块按 Sirius 标准能力接入，而不是修改公共框架。

详见[统一身份解析](./identity-resolution.md)。

## 测试策略

测试与代码放在对应 `__tests__`：

| 测试层              | 必测内容                         | Order 示例                           |
| ------------------- | -------------------------------- | ------------------------------------ |
| Domain unit         | 不变量、状态转换、边界和快照隔离 | 空明细、重复 SKU、非法状态、版本递增 |
| Application unit    | 编排、幂等、并发、not-found      | replay、Key 冲突、插入竞争、旧版本   |
| Adapter integration | migration、唯一约束、CAS、事务   | PostgreSQL 幂等唯一键和乐观更新      |
| HTTP component      | DTO、Header、认证、错误映射      | 400、401、409、422、统一响应         |
| Web→REST component  | 上下文、契约和安全故障           | idempotency/actor 透传、非法响应 502 |

本地快速验证：

```bash
pnpm check
pnpm test:coverage
pnpm test:e2e
```

真实依赖验证需要 `TEST_DATABASE_URL` 和 `TEST_REDIS_*`，CI 已通过 PostgreSQL、Redis 服务容器执行：

```bash
pnpm test:integration
```

## 新业务模块提交清单

1. 确认业务和数据所有者是 REST，Web 只做前端适配。
2. 根据复杂度选择轻量或完整分层，不为简单 CRUD 制造空壳。
3. 为外部输入添加 class-validator DTO，为跨进程响应添加运行时 Schema。
4. 明确事务、幂等、并发、重试和错误状态；非幂等写操作禁止透明自动重试。
5. 通过 `AppConfigService` 读取配置，通过 `AppLogger` 输出结构化日志。
6. 新增表必须提供 migration；生产 Pod 不运行 migration。
7. 补齐正常、空值、上下界、并发、重复请求、下游失败和敏感信息测试。
8. 执行 `pnpm check`、`pnpm test:e2e`、架构门禁和文档构建。
