---
title: 配置管理
description: NestJS 企业级 Apollo YAML 多命名空间、校验、缓存与动态刷新。
---

# 配置管理

本项目以 Apollo YAML 为应用配置源，不加载 `.env` 文件。进程环境变量只负责在应用启动前定位 Apollo、选择 namespace 和提供访问凭据；Apollo 返回的 properties、JSON 或 YAML 会被统一转换为 JSON 对象，再通过 Zod 校验并由 `AppConfigService` 提供给 NestJS 业务模块。PostgreSQL、Redis 等业务与基础设施连接信息必须放在 Apollo namespace 中，不能用进程环境变量覆盖。

## 配置链路

```mermaid
flowchart LR
  Env["环境变量<br/>Apollo 引导参数"] --> Client["ApolloClient"]
  Common["公共 YAML<br/>common-infrastructure.yml"] --> Client
  Platform["平台服务 YAML<br/>common-platform-services.yml"] --> Client
  Rest["REST YAML<br/>microservices-rest.yml"] --> Client
  Web["可选 Web YAML<br/>microservices-web.yml"] -.启用 BFF 后.-> Client
  Client --> Parse["解析 + 顺序深度合并"]
  Parse --> Validate["Zod 校验"]
  Parse --> Cache["原始 namespace + 最终配置<br/>原子双快照缓存"]
  Validate --> Cache
  Validate --> Config["AppConfigService.current<br/>只读 JSON 对象"]
  Config --> Infra["基础设施 Provider"]
  Config --> Business["业务模块"]
```

配置优先级由 `APOLLO_NAMESPACES` 的顺序决定，越靠后的 namespace 优先级越高。例如：

```bash
export APOLLO_NAMESPACES=common-infrastructure.yml,common-platform-services.yml,microservices-rest.yml
```

先加载公司的公共 PostgreSQL、Redis、MinIO 等基线，再用应用私有配置覆盖其中的指定字段。

公共基础设施 namespace 只关联 REST AppId。启用 Web 后，Web 与 REST 都可加载不含数据库密钥的 `common-platform-services.yml`，统一获得 Sirius/Audit/Message 服务地址；Web 不加载 `common-infrastructure.yml`。

## Apollo 引导变量

| 变量                                                      | 默认值                             | 说明                                              |
| --------------------------------------------------------- | ---------------------------------- | ------------------------------------------------- |
| `NODE_ENV`                                                | `development`                      | `development`、`test` 或 `production`             |
| `PORT`                                                    | —                                  | 可选监听端口覆盖；仅用于 Pod/本地引导             |
| `APOLLO_ENABLED`                                          | `false`                            | 本地默认关闭；生产环境必须为 `true`               |
| `APOLLO_CONFIG_URL`                                       | `http://apollo-configservice:8080` | Config Service 地址                               |
| `APOLLO_APP_ID`                                           | `microservices-api`                | 本地兼容默认；生产必须显式设置 rest/web AppId     |
| `APOLLO_CLUSTER`                                          | `default`                          | Apollo 集群                                       |
| `APOLLO_NAMESPACES`                                       | `application`                      | 逗号分隔；按从低到高优先级加载                    |
| `APOLLO_ACCESS_KEY`                                       | —                                  | 可选访问密钥，请从密钥管理器注入                  |
| `APOLLO_CLIENT_IP`                                        | —                                  | 可选实例 IP，用于 IP 灰度                         |
| `APOLLO_LABEL`                                            | —                                  | 可选 Label 灰度标记                               |
| `APOLLO_CACHE_DIR`                                        | `/tmp/apollo-cache`                | 最近有效快照的可写目录                            |
| `APOLLO_CACHE_MAX_AGE_MS`                                 | `604800000`                        | 缓存最大年龄；`0` 表示不限制                      |
| `APOLLO_REQUEST_TIMEOUT_MS`                               | `10000`                            | 普通配置请求超时                                  |
| `APOLLO_LONG_POLL_ENABLED`                                | `true`                             | 是否启用 notification 长轮询                      |
| `APOLLO_LONG_POLL_TIMEOUT_MS`                             | `70000`                            | 长轮询超时，必须覆盖 Apollo 的 60 秒保持时间      |
| `APOLLO_RETRY_MIN_DELAY_MS` / `APOLLO_RETRY_MAX_DELAY_MS` | `1000` / `30000`                   | 长轮询失败后的抖动指数退避范围                    |
| `APOLLO_REFRESH_INTERVAL_MS`                              | `300000`                           | 防止通知丢失的周期性全量校准间隔                  |
| `APOLLO_STARTUP_STRATEGY`                                 | `cache-fallback`                   | `fail-fast`、`cache-fallback` 或 `local-fallback` |

OpenTelemetry 也属于进程启动前的引导配置，使用 `OTEL_ENABLED`、
`OTEL_EXPORTER_OTLP_ENDPOINT`、`OTEL_SERVICE_NAME`、`OTEL_EXPORT_INTERVAL_MS` 和
`OTEL_TRACE_SAMPLE_RATIO`。完整说明见[可观测性与日志上下文](./guide/observability.md)。

生产部署最小示例：

```bash
export NODE_ENV=production
export APOLLO_ENABLED=true
export APOLLO_CONFIG_URL=http://apollo-config-service.apollo.svc:8080
export APOLLO_APP_ID=microservices-rest
export APOLLO_CLUSTER=default
export APOLLO_NAMESPACES=common-infrastructure.yml,common-platform-services.yml,microservices-rest.yml
export APOLLO_ACCESS_KEY='<由密钥管理器注入>'
export APOLLO_STARTUP_STRATEGY=fail-fast
export APOLLO_CACHE_DIR=/var/run/microservices/apollo-cache
```

## YAML namespace 与覆盖规则

可直接以[公共基础设施模板](./apollo-common-infrastructure.yml)、[公共平台服务模板](./apollo-common-platform-services.yml)、[REST 模板](./apollo-rest.yml)和[Web 模板](./apollo-web.yml)为起点。Apollo YAML namespace 的 HTTP 响应仍是 `configurations.content` 字符串；客户端会自动完成 YAML 到 JSON 的转换，业务层不需要感知 Apollo 响应格式。

合并规则固定如下：

- 普通对象递归合并，后面的 namespace 覆盖前面的同名字段。
- 数组整体替换，不按下标合并。
- 字符串、数字、布尔值和 `null` 直接覆盖。
- properties namespace 的点分键会转换成嵌套对象。
- `__proto__`、`prototype`、`constructor` 等危险字段会被拒绝。
- YAML/JSON 根节点必须是对象；TXT/XML namespace 不允许作为应用配置。

例如，公共配置：

```yaml
common_pg:
  url: postgresql://app:change-me@postgres.internal:5432/app
  poolMax: 20
common_redis:
  enabled: true
  mode: cluster
  nodes:
    - host: redis-node-0.internal
      port: 6379
    - host: redis-node-1.internal
      port: 6379
  tls: true
```

应用配置：

```yaml
database:
  poolMax: 30
auth:
  timeoutMs: 1500
```

namespace 合并后的关键字段如下（为便于阅读省略其他 Schema 默认字段）：

```json
{
  "database": {
    "url": "postgresql://app:change-me@postgres.internal:5432/app",
    "poolMax": 30
  },
  "redis": {
    "enabled": true,
    "mode": "cluster",
    "nodes": [
      { "host": "redis-node-0.internal", "port": 6379 },
      { "host": "redis-node-1.internal", "port": 6379 }
    ],
    "tls": true
  },
  "auth": {
    "timeoutMs": 1500
  }
}
```

公共配置的顶层 `common_<section>` 前缀会被统一移除，例如 `common_redis`、`common_minio` 会规范化为业务侧的 `redis`、`minio`；`common_pg` 作为企业别名会规范化为 `database`。YAML 嵌套结构与 properties 点分键（例如 `common_pg.poolMax`）均受支持。规范化后的分组仍须在 `ApplicationConfig` Schema 中声明，未知分组不会绕过类型校验进入业务配置。

每个 namespace 会先独立完成前缀规范化，再严格按 `APOLLO_NAMESPACES` 的声明顺序合并，因此跨 namespace 时始终由后面的配置覆盖前面的配置。同一个 namespace 同时包含公共别名和标准键时，标准键优先。

该对象会通过完整的 `ApplicationConfig` Schema 补充代码安全默认值并执行校验，因此实际的 `config.current` 包含所有配置分组。

## 企业环境落地步骤

1. 在每套 Apollo 环境创建 `microservices-rest` AppId；只有启用 BFF 后才创建 `microservices-web` AppId。环境隔离通过对应的 Apollo 环境和集群完成，不在 YAML 中增加 `dev/test/prod` 分支。
2. 创建或复用公共 YAML namespace `common-infrastructure.yml`，发布 PostgreSQL、Redis、MinIO 等共享基线，并确保应用已关联或具有读取权限。
3. 创建 `common-platform-services.yml`，放置 Auth/Audit/Message 的公共地址和超时，不得混入数据库凭据。
4. 创建 `microservices-rest.yml` 私有 namespace；启用 BFF 后再创建 `microservices-web.yml`。REST 可覆盖公共基础设施字段；Web 只配置应用、CORS 和 `restClient`，不得消费数据库配置。
5. 在部署清单中按低优先级到高优先级设置 `APOLLO_NAMESPACES`。namespace 顺序是配置契约的一部分，变更顺序必须经过评审。
6. 通过 Kubernetes Secret 或公司的密钥管理平台注入 `APOLLO_ACCESS_KEY` 和业务密钥，不要提交到 Git，也不建议把明文密码放入 Apollo。
7. 先在测试环境发布 namespace，启动服务并检查配置来源、修订号和健康检查，再按公司的 Apollo 发布流程逐环境推进。

## 启动、缓存与故障策略

| 策略             | 行为                                                                         | 建议场景                           |
| ---------------- | ---------------------------------------------------------------------------- | ---------------------------------- |
| `fail-fast`      | Apollo 首次拉取、解析或校验失败时中止启动                                    | 要求所有实例配置严格一致的生产环境 |
| `cache-fallback` | 远端失败时仅允许使用身份匹配、完整且未过期的最近有效快照；没有快照则启动失败 | 接受 Apollo 短时不可用的生产环境   |
| `local-fallback` | 远端和缓存都不可用时允许使用代码默认值                                       | 本地开发或显式接受降级的环境       |

缓存同时保存两类数据：各 namespace 格式化后的原始文档用于后续增量合并，`resolvedConfig` 保存经过公共前缀规范化、类型转换、默认值补齐和 Zod 校验后的最终 JSON 快照。`resolvedConfig` 与提交给 `AppConfigService.current` 的配置值一致；缓存恢复时仍会再次通过同一 Schema 校验，避免直接信任磁盘内容。

缓存按 Config URL、AppId、Cluster、配置 Schema 版本和 namespace 顺序隔离，带 SHA-256 完整性校验，以临时文件加原子重命名方式写入，文件权限为 `0600`。缓存格式和配置 Schema 版本不匹配时不会回退到旧快照。坏 YAML、非法字段或 Schema 校验失败时，当前内存配置与缓存都不会被污染。

Kubernetes 中应为 `APOLLO_CACHE_DIR` 挂载仅容器用户可读写的目录。使用 `emptyDir` 只能覆盖同一 Pod 生命周期内的容器重启；如果希望 Pod 重建后仍能回退到最后有效配置，应使用受保护的持久卷。

## 动态刷新

客户端使用 Apollo notification v2 长轮询接收 namespace 变化，并以带抖动的指数退避处理网络故障。周期性全量校准用于修复通知丢失。单个 namespace 变化时只重新请求变化文档，但最终对象始终按完整 namespace 顺序重新计算和校验。

`AppConfigService.status` 提供当前来源、修订号、最后成功/失败时间和长轮询状态，不暴露配置值，可接入日志、指标或内部健康检查。

| 配置类型                                        | 刷新后的行为                  |
| ----------------------------------------------- | ----------------------------- |
| Auth/Audit/Message、`restClient` 超时与目标地址 | 后续读取可立即看到新快照      |
| 数据库、Redis、MinIO 连接参数                   | Provider 已初始化，需重启服务 |
| HTTP 端口、全局前缀、日志初始化参数             | 建议重启                      |
| 网关 Header 映射、Sirius 地址与超时             | 后续请求立即使用新快照        |

代码通过 `APPLICATION_CONFIG_ACTIVATION` 对每一个顶层配置 section 做穷举分类；新增 section
但未声明 `dynamic` 或 `restart-required` 时 typecheck 会失败。运行期或文档需要判断配置生效方式时，
使用公开的 `configActivation(section)`，不要各自维护第二份映射。

## 在 NestJS 业务模块中使用

`ApplicationConfigModule` 是全局模块，业务模块直接注入 `AppConfigService`：

```ts
import { Injectable } from '@nestjs/common';
import { AppConfigService } from '@nova-cbb/config';

@Injectable()
export class ExampleService {
  constructor(private readonly config: AppConfigService) {}

  execute(): void {
    if (!this.config.current.message.enabled) return;
    const timeout = this.config.current.message.timeoutMs;
    // 使用 timeout 执行业务调用
  }
}
```

`config.current` 每次读取都返回最新、经过校验且冻结的只读快照。不要在构造函数中长期缓存动态业务字段，否则不会看到后续 Apollo 更新。业务模块不得直接调用 Apollo，也不得自行解析 YAML。

只有需要维护派生状态的平台组件才需要订阅变更，并应在模块销毁时取消订阅：

```ts
const unsubscribe = this.config.onChange((next) => {
  this.auditEnabled = next.audit.enabled;
});

unsubscribe();
```

## 配置校验范围

当前 Schema 覆盖：

- `app`、`log`、`http`、`auth`、`audit`、`message`
- `database`、`redis`（单机/集群）、`minio`
- `restClient`

`database.enabled` 与 `redis.enabled` 默认均为 `true`；Redis 默认 `cluster`，YAML 中的 `redis.nodes` 使用原生 `{ host, port }[]`，并可通过 `username`、`password`、`tls` 设置集群认证与加密。生产校验会拒绝 localhost/loopback Redis 端点，避免 Apollo 漏配后误连 Pod 自身。旧 properties namespace 的逗号字符串只用于滚动兼容，新配置不要继续使用。只有明确的本地单机场景才设置 `redis.mode: single` 与 `redis.url`。

`auth` 不再包含运行模式。同步请求优先使用完整网关身份；身份 Header 全部缺失时才通过 Bearer Token 请求 Sirius。可配置的 `auth.gatewayHeaders`、失败边界和异步任务用法见[统一身份解析](./guide/identity-resolution.md)。旧 `auth.mode` 仅在滚动迁移期间兼容读取并被丢弃。

类型错误、非法端口、无效 URL、缺失的必需结构都会产生可读错误。新增配置时必须先扩展 `ApplicationConfig` Schema 和示例 YAML，再在对应 `__tests__` 中补充解析、覆盖和非法值测试。若 Schema 或规范化规则发生不向后兼容的变化，还必须递增 `APPLICATION_CONFIG_SCHEMA_VERSION`，避免新版本应用误用旧版最终快照。
