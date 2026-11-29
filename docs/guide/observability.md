---
title: 可观测性与日志上下文
description: OpenTelemetry OTLP traces、metrics、异步日志上下文与生产接入边界。
---

# 可观测性与日志上下文

项目将可观测性启动逻辑放在独立的 `packages/observability`，避免继续扩大
`platform-http` 的职责。生产启动命令和 Docker 镜像通过 Node `--require` 在 NestJS、HTTP、
PostgreSQL、Redis 等模块加载前注册插桩。

## 默认行为

- `OTEL_ENABLED=false` 时不创建 SDK、Exporter 或后台定时器，内网没有 Collector 也能正常运行。
- 启用后通过 OTLP/protobuf 输出 traces 和 metrics，不对外开放额外管理端口。
- Collector 不可用不会改变业务响应或 readiness；必须通过 Exporter/Collector 自身指标告警。
- 关闭进程时会尝试 flush 和 shutdown SDK，但不能把进程退出时的最后一批遥测视为可靠审计。

## 引导变量

| 变量                          | 默认值                       | 说明                                                       |
| ----------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `OTEL_ENABLED`                | `false`                      | 是否创建 OpenTelemetry SDK                                 |
| `OTEL_SERVICE_NAME`           | `APOLLO_APP_ID`              | 可选服务名覆盖，必须为非空字符串                           |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector:4318` | OTLP HTTP 基础地址，代码追加 `/v1/traces` 和 `/v1/metrics` |
| `OTEL_EXPORT_INTERVAL_MS`     | `60000`                      | metrics 导出周期，最小 1000ms                              |
| `OTEL_TRACE_SAMPLE_RATIO`     | `0.1`                        | 根 Span 采样率，范围 0～1；父采样决策会继续传播            |

生产示例：

```bash
export OTEL_ENABLED=true
export OTEL_SERVICE_NAME=orders-rest
export OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector.observability.svc:4318
export OTEL_EXPORT_INTERVAL_MS=60000
export OTEL_TRACE_SAMPLE_RATIO=0.1
```

不要在 OTLP URL、resource attribute 或 span attribute 中放 token、密码、Cookie、SQL 参数或业务
敏感正文。当前仅显式启用 HTTP、Express、NestJS、PostgreSQL、ioredis、Pino 和 Node runtime
插桩；不引入文件系统、云厂商或未使用数据库的探针，也没有开启请求/响应 Header 和 Body 捕获。

## 本地验证

正式生产镜像已经使用预加载器。本地开发如需发送遥测，先构建 workspace package，再显式加载：

```bash
pnpm --filter @nova-cbb/observability build
OTEL_ENABLED=true \
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 \
NODE_OPTIONS='--require @nova-cbb/observability/register' \
pnpm dev:rest
```

Collector 地址必须是内网可访问地址。离线环境只需要将锁文件中的 OpenTelemetry 包同步到公司 npm
制品库；应用运行和 Compodoc 浏览都不需要访问公网。

## 类 MDC 日志上下文

`LogContextService` 使用 Node.js `AsyncLocalStorage` 保存当前请求上下文。全局认证 Guard 完成后，
`RequestLogContextInterceptor` 自动把以下可信字段附加到业务 `AppLogger` 输出：

- `requestId`
- `actorId`、`tenantId`、`organizationId`、`identitySource`
- 从合法 W3C `traceparent` 提取的 `traceId`

业务仍只需使用公开 Logger：

```ts
const logger = appLogger.forContext(OrdersApplication.name);
logger.info('order placed', { orderId });
```

无需逐层手动传递 requestId。请求上下文字段优先于业务自定义字段，避免业务代码伪造 actorId 或
requestId。异步任务没有 HTTP 上下文时，应在任务入口通过 `LogContextService.run()` 建立 jobId、
actorId 和 traceId 上下文。

## 生产验收

代码接入不代表可观测平台已经完成。上线前仍必须验证：

1. Collector 高可用、容量、内存限制、队列、重试和后端认证。
2. HTTP、PostgreSQL、Redis 和下游 HTTP spans 能端到端关联，且不泄漏敏感字段。
3. HTTP RED、Node.js event loop/heap/GC、连接池、Apollo 刷新和业务指标进入 Dashboard。
4. 告警绑定 SLO、值班人和 Runbook；Collector 故障不会触发业务 Pod 重启风暴。
5. 采样率和高基数属性经过容量评审，不把 userId、URL 原始参数等作为无限基数 metric label。
