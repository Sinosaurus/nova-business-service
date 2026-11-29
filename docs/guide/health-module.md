---
title: 健康检查模块详解
description: health 目录下 Kubernetes 存活/就绪探针的具体作用。
---

# 健康检查模块（health）

路径：`packages/platform-http/src/health/`，由 web/rest 的 `HttpPlatformModule` 统一加载。

提供 Kubernetes 部署所需的**存活探针（liveness）与就绪探针（readiness）**端点。

## 目录结构

```text
health/
  health.controller.ts          # 存活与就绪端点
  health.module.ts              # 注册 Apollo contributor
  readiness.registry.ts         # 可扩展就绪检查注册中心
  apollo-config.readiness.ts    # Apollo 配置状态检查
```

## 端点说明

| 端点                    | 类型     | 用途               | 说明                                                              |
| ----------------------- | -------- | ------------------ | ----------------------------------------------------------------- |
| `GET /api/health/live`  | 存活探针 | 判断进程是否存活   | 进程存活即返回 `{ status: 'ok' }`，不检查外部依赖                 |
| `GET /api/health/ready` | 就绪探针 | 判断是否可接收流量 | 检查堆内存和已注册的 Apollo、PostgreSQL、Redis、MinIO contributor |

两个端点均通过 `@Public()` 标记，**无需认证**，保证 Kubernetes 探针可以直接访问。

## 实现要点

```ts
@ApiTags('health')
@Public() // 跳过 AuthGuard
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
    private readonly readiness: ReadinessRegistry,
  ) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
      ...this.readiness.indicators(),
    ]);
  }
}
```

- `live`：简单存活检查，进程活着就返回 OK。
- `ready`：检查堆内存是否超过 512MB 阈值，并执行 `ReadinessRegistry` 中的全部检查项。
- `HealthModule` 默认注册 Apollo 配置检查；启用 Apollo 但仅有本地默认配置时返回 `down`，缓存或 Apollo 快照可用时返回 `up`，最近刷新失败会在详情中标记 `degraded`。
- REST 的 `DatabaseModule`、`RedisModule` 和 `MinioModule` 分别注册 PostgreSQL、Redis 连通性及配置 bucket 存在性检查；未启用 Redis/MinIO 时不阻塞就绪状态。
- contributor 抛出的驱动错误不会直接暴露到响应中，只返回脱敏后的失败信息。

## Kubernetes 配置

`deploy/k8s/deployment.yaml` 中对应探针：

```yaml
readinessProbe:
  httpGet: { path: /api/health/ready, port: http }
  initialDelaySeconds: 10
  periodSeconds: 10
livenessProbe:
  httpGet: { path: /api/health/live, port: http }
  initialDelaySeconds: 15
  periodSeconds: 15
```

## 扩展自有依赖

新增消息队列或其他关键依赖时，实现 `ReadinessContributor`，并在对应基础设施模块的生命周期中注册和注销：

```ts
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ReadinessContributor, ReadinessRegistry } from '@sinosaurus/platform-http';

@Injectable()
export class MessageBrokerReadiness implements ReadinessContributor, OnModuleInit, OnModuleDestroy {
  readonly name = 'message_broker';
  private unregister?: () => void;

  constructor(private readonly readiness: ReadinessRegistry) {}

  onModuleInit() {
    this.unregister = this.readiness.register(this);
  }

  async check() {
    const reachable = await this.pingBroker();
    return { status: reachable ? ('up' as const) : ('down' as const) };
  }

  onModuleDestroy() {
    this.unregister?.();
  }
}
```

检查名称必须唯一且符合标识符格式。只有影响实例能否安全接收流量的关键依赖才应进入 readiness；外部非关键依赖的短暂失败应通过日志、指标或业务降级处理，避免无意义地摘除 Pod。
