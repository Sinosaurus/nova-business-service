---
title: 模块总览
description: REST 默认应用、可选 Web BFF 与共享 packages 的职责和依赖规则。
---

# 模块总览

```text
apps/
  rest/src/
    modules/             REST 领域 API：todos、articles、orders、service-api
    infra/               PG、Redis、MinIO
    app.module.ts
    main.ts
  web/src/
    modules/             前端 BFF 业务与 DTO：todos、orders
    infra/rest-client/   调用 REST 的唯一网络适配器
    app.module.ts
    main.ts
packages/
  config/                Apollo 与类型化配置
  logger/                统一结构化日志
  observability/         可选 OpenTelemetry SDK 与 OTLP 导出
  platform-http/         HTTP 横切能力与探针
  service-clients/       Feign 风格 Auth/Audit/Message 客户端
  contracts/             跨进程契约
```

## 应用模块

| 路径                             | 所有者            | 说明                       |
| -------------------------------- | ----------------- | -------------------------- |
| `apps/rest/src/modules`          | REST 业务团队     | 领域规则、事务和对内 API   |
| `apps/rest/src/infra`            | 平台/REST 团队    | 仅 REST 使用的外部资源连接 |
| `apps/web/src/modules`           | 可选 Web/BFF 团队 | 前端聚合、裁剪和渠道规则   |
| `apps/web/src/infra/rest-client` | 可选 Web/BFF 团队 | REST HTTP 边界与错误映射   |

## 全局横切能力

`HttpPlatformModule` 在 web/rest 中统一注册认证、限流、审计、请求日志上下文、响应包装和异常过滤；`StructuredLoggerModule` 注册同一套 Pino JSON 格式；`@nova-cbb/observability/register` 在生产进程加载 NestJS 前按需注册 OpenTelemetry；`configureHttpApplication` 统一 Helmet、CORS、body limit、ValidationPipe、Swagger 和优雅关闭。

业务模块无需重复实现这些能力，也不得为了复用而把具体领域 service 放进 packages。
