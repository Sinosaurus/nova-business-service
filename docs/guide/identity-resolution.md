---
title: 统一身份解析
description: 网关用户 Header 优先、Sirius Token 无感回退与异步任务身份解析。
---

# 统一身份解析

业务代码只消费统一的 `AuthenticatedUser`，不需要知道身份来自网关还是 Sirius，也不在公共框架中执行 RBAC/ABAC 权限判断。

## 解析顺序

```mermaid
flowchart TD
  Request[HTTP 请求] --> Gateway{网关身份 Header}
  Gateway -->|完整且合法| Actor[构建 AuthenticatedUser]
  Gateway -->|部分存在或非法| Reject[401 Invalid gateway identity]
  Gateway -->|全部缺失| Token{合法 Bearer Token}
  Token -->|否| Missing[401 Missing identity]
  Token -->|是| Sirius[Sirius 用户解析接口]
  Sirius -->|成功| Actor
  Sirius -->|401 / 403| Invalid[401 Invalid bearer token]
  Sirius -->|超时 / 5xx| Unavailable[503 Authentication service unavailable]
```

完整网关身份始终优先，即使请求同时带 Bearer Token 也不会重复调用 Sirius。只有所有已配置身份 Header 都不存在时才允许 Token 回退；一旦出现任意身份 Header但缺少用户 ID、重复、超长或格式错误，立即拒绝，避免错误网关配置被回退链路长期掩盖。

## Apollo 配置

不再配置 `auth.mode`。旧值 `development`/`remote` 在滚动迁移期间仍可被读取，但会被解析器丢弃，不影响运行路径。

```yaml
auth:
  baseUrl: http://sirius-auth-service
  verifyPath: /api/internal/v1/auth/verify
  timeoutMs: 3000
  gatewayHeaders:
    userId: x-user-id
    username: x-user-name
    roles: x-user-roles
    tenantId: x-tenant-id
    organizationId: x-organization-id
    actorType: x-actor-type
```

Header 名称会统一转为小写且必须互不重复。`userId` 是建立网关身份的唯一必填字段；`actorType` 可为 `user`、`service` 或 `system`，默认 `user`；roles 只作为上下文信息传递，不触发权限校验。

## Controller 使用

`HttpPlatformModule` 已全局安装 Guard。业务 Controller 不解析 Header，也不直接调用 Sirius：

```ts
import { CurrentActor, type AuthenticatedUser } from '@nova-cbb/platform-http';

@Get(':id')
get(@Param('id') id: string, @CurrentActor() actor: AuthenticatedUser) {
  return this.orders.get(id, actor.id);
}
```

兼容的 `@CurrentUser()` 仍可使用，新业务推荐 `@CurrentActor()`，因为调用者也可能是其他微服务或系统任务。

公开端点使用 `@Public()`，例如 liveness/readiness。不要在业务代码中根据 `actor.source` 决定业务规则；该字段只用于审计、指标和故障诊断。

## 异步任务

Worker 根模块只需导入 `IdentityModule`，不必加载 HTTP Guard、限流、审计或响应拦截器；随后可显式注入 `IdentityResolver`，通过请求携带的 Token 解析用户：

```ts
@Module({
  imports: [ApplicationConfigModule, StructuredLoggerModule.forRoot(), IdentityModule],
})
export class WorkerModule {}
```

```ts
const actor = await this.identityResolver.resolveFromToken(
  command.authorization,
  command.requestId,
);
```

对于延迟执行任务，优先在入队前解析身份并保存最小用户快照，避免执行时 Token 已过期：

```ts
interface JobEnvelope<T> {
  version: 1;
  jobId: string;
  requestId: string;
  actor: Pick<AuthenticatedUser, 'id' | 'username' | 'tenantId' | 'actorType'>;
  payload: T;
}
```

只有任务必须获取最新用户资料时才传递短期 Token。Token 不得进入日志、trace、普通数据库字段或未加密的死信消息；队列消息应设置 TTL，并优先使用 Sirius 提供的委托/OBO 凭证。

没有用户的定时任务使用明确的系统身份，而不是伪造普通用户：

```ts
const actor = this.identityResolver.system('order-timeout-job', 'Order timeout worker');
```

## 生产信任边界

REST 对网关 Header 的信任建立在部署边界上，而不是“Header 名称看起来可信”：

- 网关必须先删除外部请求携带的同名身份 Header，再写入真实身份。
- REST Service 不直接暴露公网，NetworkPolicy 只允许统一网关访问 Pod。
- 推荐网关到服务使用 mTLS、服务网格身份或签名用户载荷。
- 网关用户 Header 只做身份建立；当前服务不重复校验权限。
- 日志继续对 Authorization、Cookie、token、secret 等字段脱敏。

生产监控应区分 `gateway` 与 `sirius-token` 命中数。Token 回退比例异常升高通常意味着网关注入失败，即使业务暂时成功也必须告警。

## 本地验证

直接模拟网关身份：

```bash
curl \
  -H 'x-user-id: user-001' \
  -H 'x-user-name: Alice' \
  -H 'x-user-roles: reader,operator' \
  http://localhost:3000/api/service/v1/todos
```

完全不提供网关身份时通过 Token 回退：

```bash
curl \
  -H 'Authorization: Bearer <sirius-token>' \
  http://localhost:3000/api/service/v1/todos
```

不要同时只传 `x-user-name` 和 Token；这属于部分网关身份，会返回 `401 Invalid gateway identity`，不会调用 Sirius。
