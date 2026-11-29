---
title: 服务调用示例
description: REST 直接服务前端/微服务、可选 Web 调用 REST，以及 Feign 风格外部客户端。
---

# 服务调用示例

本项目把调用方向明确分为三类：前端/其他微服务经网关调用 REST、可选 Web BFF 调用 REST、应用调用 Sirius/Audit/Message 平台微服务。所有跨服务请求都设置超时并传播请求 ID 与 W3C trace 上下文。本项目建立统一用户上下文，但不重复建设权限模型。

```mermaid
flowchart LR
  Caller[其他微服务] --> Gateway[统一网关]
  Browser[前端] --> Gateway
  Gateway -->|可信用户 Header| Rest[REST Pod]
  Gateway -.启用后.-> Web[可选 Web BFF]
  Web -.通过网关.-> Rest
  Web --> Audit[Audit Service]
  Rest -.仅 Header 缺失时.-> Auth[Sirius]
  Rest --> Audit
  Rest --> Message[Message Service]
```

## 1. REST 提供 API 给其他微服务

示例控制器位于 `apps/rest/src/modules/service-api/service-api.controller.ts`，稳定入口为 `/api/service/v1`，目前提供 Todo CRUD 和消息发送示例。

其他 Node.js 微服务调用单条 Todo：

```ts
const response = await fetch(
  'https://api.example.com/api/service/v1/todos/8f8a2e8e-6bf4-4b7d-ae8b-e88e30253ce4',
  {
    headers: {
      authorization: `Bearer ${serviceToken}`,
      'x-request-id': requestId,
    },
    signal: AbortSignal.timeout(3000),
  },
);

if (!response.ok) throw new Error(`REST request failed: ${response.status}`);
const { data: todo } = await response.json();
```

仅在本地开发时，可以用与生产网关相同的 Header 直连 REST 验证：

```bash
curl \
  -H 'x-user-id: service-demo' \
  -H 'x-user-roles: service' \
  -H 'x-request-id: demo-request-1' \
  http://localhost:3000/api/service/v1/todos/8f8a2e8e-6bf4-4b7d-ae8b-e88e30253ce4
```

生产环境必须调用网关地址，不得直连 REST Service。网关先删除调用方自行传入的身份 Header，再注入可信用户信息。完整网关身份直接使用；全部身份 Header 缺失时，REST 才把 bearer token 交给 Sirius。部分 Header 不会降级到 Token。

## 2. 可选 Web 调用 REST

默认情况下前端经网关直接调用 REST。需要页面聚合后才启用 Web，并由前端调用 Web 的 `/api/todos`。Web 业务 service 注入 `TodoRestClient`，该客户端相当于 Todo REST API 的 Feign client：

```ts
@Injectable()
export class TodosService {
  constructor(private readonly restTodos: TodoRestClient) {}

  findOne(id: string, context: RestRequestContext) {
    return this.restTodos.findOne(id, context);
  }
}
```

`TodoRestClient` 固定调用 REST 的版本化路径 `/api/service/v1/todos`，并使用 `@nova-cbb/contracts` 的 Zod Schema 验证真实响应。底层 `RestClientService` 与平台客户端共同复用 `ServiceHttpClient`，统一处理 baseUrl、超时、身份与请求 ID 透传、W3C trace、响应 envelope 解包、结构化错误日志，以及 5xx 到安全 502 的映射。

调用链：

```text
GET Web /api/todos/:id
  → apps/web TodosController
  → apps/web TodosService
  → TodoRestClient.findOne()
  → GET Rest /api/service/v1/todos/:id
```

## 3. 写请求幂等与并发

写请求通过同一传输层传播幂等键。例如 `OrderRestClient.place()` 将前端的 `Idempotency-Key` 传给 REST；REST 以请求指纹和数据库唯一约束处理重复调用与并发竞争。状态变更通过 `expectedVersion` 实现乐观并发，不进行透明自动重试。完整示例见[业务开发与分层示例](./guide/business-development.md)。

## 4. Feign 风格平台客户端

`@nova-cbb/service-clients` 对业务暴露强类型方法：

```ts
constructor(private readonly messages: MessageServiceClient) {}

send(input: SendMessageCommand, requestId: string) {
  return this.messages.send(input, {
    authorization: 'Bearer ...',
    requestId,
  });
}
```

| 客户端                 | 方法       | 目标微服务      | 策略                              |
| ---------------------- | ---------- | --------------- | --------------------------------- |
| `AuthServiceClient`    | `verify()` | Auth Service    | 401/403 转未认证，网络故障转 503  |
| `AuditServiceClient`   | `record()` | Audit Service   | best-effort，失败记录结构化 error |
| `MessageServiceClient` | `send()`   | Message Service | 禁用时 503，远端错误统一映射      |

共同传输能力由 `ServiceHttpClient` 提供，Web → REST 也复用同一内核。新增外部微服务时，新建一个 typed client 声明业务方法并复用该传输层；不要在 controller/service 中直接拼 URL 或调用 `fetch`。

## 配置

```yaml
auth:
  baseUrl: http://auth-service
  verifyPath: /api/internal/v1/auth/verify
  timeoutMs: 3000
  gatewayHeaders:
    userId: x-user-id
    username: x-user-name
    roles: x-user-roles

audit:
  enabled: true
  baseUrl: http://audit-service
  eventsPath: /api/internal/v1/audit/events
  timeoutMs: 2000

message:
  enabled: true
  baseUrl: http://message-service
  sendPath: /api/internal/v1/messages
  timeoutMs: 3000
```

平台服务 URL 建议放在不含 PG/Redis 密钥的 `common-platform-services.yml`，Web 和 REST 都可安全订阅；REST 专属基础设施仍放在 `common-infrastructure.yml`。
