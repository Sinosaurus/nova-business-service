---
title: 共享平台能力
description: config、logger 与 platform-http packages 的职责和用法。
---

# 共享平台能力

原先位于单个 API 应用中的 common/config/health 已拆成独立 workspace package，供 web/rest 使用。

## @nova-cbb/config

路径：`packages/config/src/`

提供 `ApplicationConfigModule`、`AppConfigService`、Apollo client 和 Zod schema。业务代码统一这样读取：

```ts
import { AppConfigService } from '@nova-cbb/config';
```

## @nova-cbb/logger

路径：`packages/logger/src/`

应用根模块只需导入：

```ts
StructuredLoggerModule.forRoot();
```

业务代码通过公开的 `AppLogger` 增加结构化日志，不直接依赖 Pino：

```ts
import { AppLogger, type LoggerApi } from '@nova-cbb/logger';

@Injectable()
export class OrdersService {
  private readonly logger: LoggerApi;

  constructor(logger: AppLogger) {
    this.logger = logger.forContext(OrdersService.name);
  }

  complete(orderId: string) {
    this.logger.info('order completed', { orderId });
  }
}
```

公开方法为 `trace/debug/info/warn/error/fatal`。`forContext()` 返回不可变的 scoped logger，避免多个单例 service 通过 `setContext()` 相互覆盖上下文。

每条 JSON 日志使用统一字段：`service`、`environment`、`level`、`timestamp`、`message`。HTTP 日志还使用 `requestId`、`httpRequest`、`httpResponse`、`durationMs`、`error`。统一规则包括：

- 复用或生成 `x-request-id` 并回写响应头。
- 4xx 为 warn、5xx 为 error，健康探针不产生访问日志。
- 脱敏 authorization、cookie、password、token、secret、accessKey、secretKey。
- 通过 `AsyncLocalStorage` 自动把可信 requestId、actor、tenant 和 traceId 附加到业务日志，作用类似 Java MDC。

## @nova-cbb/observability

路径：`packages/observability/src/`

提供生产进程预加载的 OpenTelemetry SDK，通过 OTLP/protobuf 输出 traces 和 metrics。默认关闭，
不会要求离线环境必须存在 Collector。配置、采样、数据安全和本地验证见
[可观测性与日志上下文](./observability.md)。

## @nova-cbb/service-clients

路径：`packages/service-clients/src/`

这是面向 NestJS 的 Feign 风格客户端层。`AuthServiceClient`、`AuditServiceClient` 和 `MessageServiceClient` 提供可注入、可 mock 的强类型方法；共享 `ServiceHttpClient` 统一 URL、超时、Header 透传、响应解包、错误映射和调用日志。

- 完整网关用户 Header 由公共身份解析器直接消费；全部缺失时才委托 Sirius 通过 token 获取用户。
- Audit Interceptor 将事件发送给 Audit 微服务；传输失败记录 error，但不改变业务响应。
- 业务模块调用 Message 微服务时注入 `MessageServiceClient`。
- 新客户端只声明领域方法，不在业务层拼接 URL 或直接 `fetch`。

## @nova-cbb/platform-http

路径：`packages/platform-http/src/`

`HttpPlatformModule` 提供身份/审计编排、统一响应/异常、限流和健康检查。`GatewayIdentityResolver` 与 `IdentityResolver` 实现网关优先、Sirius Token 回退；实际 Sirius/Audit 调用由 `service-clients` 完成。`configureHttpApplication()` 统一应用引导。业务模块可从包入口使用 `@CurrentActor()`（兼容 `@CurrentUser()`）、`@Public()`、`PaginationDto`、`BaseEntity` 等公开能力，禁止 import 包内部路径。完整边界见[统一身份解析](./identity-resolution.md)。

统一成功响应：

```json
{
  "code": 200,
  "message": "success",
  "data": {},
  "timestamp": 1710000000000,
  "requestId": "request-id"
}
```

健康检查保持裸响应，避免探针依赖业务 envelope。
