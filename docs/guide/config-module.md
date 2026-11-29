---
title: 配置层模块详解
description: config 目录下 Apollo 集成、Zod 校验、类型化配置服务的具体作用。
---

# 配置层模块（config）

路径：`packages/config/src/`

配置层负责**应用配置的加载、校验与分发**。配置体系分为两层：

- **Bootstrap 层**：从进程环境加载，仅包含定位与认证 Apollo 所需的最小信息；项目不加载 `.env` 文件。
- **Application 层**：从 Apollo 命名空间加载，包含全部业务与基础设施配置，经 Zod 校验后类型化暴露。

## 目录结构

```text
config/
  bootstrap-config.ts        # Bootstrap 配置 schema（环境变量 + Zod）
  apollo-client.ts           # Apollo 配置中心 HTTP 客户端
  application-config.ts      # 应用配置 schema 与扁平键解析
  application-config.module.ts # 配置模块（全局），组装各 provider
  app-config.service.ts      # AppConfigService：运行时读取 + 动态刷新
```

## bootstrap-config.ts（引导配置）

通过 Zod 校验 `process.env`，产出 `BootstrapConfig`：

| 环境变量                     | 默认值                             | 说明                                      |
| ---------------------------- | ---------------------------------- | ----------------------------------------- |
| `NODE_ENV`                   | `development`                      | 运行环境                                  |
| `PORT`                       | 空                                 | 可选的监听端口引导覆盖                    |
| `APOLLO_ENABLED`             | `false`                            | 本地默认关闭；生产必须为 `true`           |
| `APOLLO_CONFIG_URL`          | `http://apollo-configservice:8080` | Config Service 地址                       |
| `APOLLO_APP_ID`              | `microservices-api`                | 本地兼容默认；生产显式设置 rest/web AppId |
| `APOLLO_CLUSTER`             | `default`                          | Apollo 集群                               |
| `APOLLO_NAMESPACES`          | `application`                      | 命名空间列表（逗号分隔）                  |
| `APOLLO_ACCESS_KEY`          | 空                                 | 签名访问密钥                              |
| `APOLLO_CACHE_DIR`           | `/tmp/apollo-cache`                | 快照缓存目录                              |
| `APOLLO_REFRESH_INTERVAL_MS` | `300000`                           | 刷新间隔                                  |
| `APOLLO_STARTUP_STRATEGY`    | `cache-fallback`                   | 启动策略                                  |

生产环境禁止 `local-fallback`。数据库、Redis、下游地址等应用配置不属于 Bootstrap，必须来自 Apollo YAML 或其经过校验的最近有效快照。

## apollo-client.ts（Apollo 客户端）

封装 Apollo HTTP API：

- `prepare()`：拉取命名空间，各自格式化后再按声明顺序深度合并。
- `loadCache()` / `saveCache()`：保存原始 namespace 与最终消费配置的双快照（`0o600` 权限）。
- 支持 Apollo HMAC 签名认证（`Authorization: Apollo <appId>:<signature>`）。

## application-config.ts（应用配置 schema）

用 Zod 定义完整的应用配置结构，覆盖：

| 配置段       | 关键字段                                                          |
| ------------ | ----------------------------------------------------------------- |
| `app`        | name、port、globalPrefix、trustProxy                              |
| `log`        | level                                                             |
| `http`       | corsOrigins、corsCredentials                                      |
| `auth`       | Sirius baseUrl/verifyPath/timeoutMs、gatewayHeaders 映射          |
| `audit`      | enabled、baseUrl、eventsPath、timeoutMs                           |
| `message`    | enabled、baseUrl、sendPath、timeoutMs                             |
| `database`   | enabled、url、ssl、poolMax                                        |
| `redis`      | enabled、mode（默认 cluster）、url、nodes、username/password、tls |
| `minio`      | enabled、endpoint、port、useSsl、accessKey、secretKey、bucket     |
| `restClient` | baseUrl、timeoutMs                                                |

`parseApplicationConfig()` 将 Apollo 扁平键（`database.url`）展开为嵌套对象并校验；`unflatten` 过滤 `__proto__`/`constructor`/`prototype` 防止原型链污染。

## application-config.module.ts（配置模块）

`@Global()` 全局模块，提供两个 provider：

- `BOOTSTRAP_CONFIG`：同步从环境变量加载。
- `AppConfigService`：异步从 Apollo 加载 → 校验 → 缓存 → 启动定时刷新。

启动策略：

- `fail-fast`：Apollo 不可达则中止启动。
- `cache-fallback`：仅回退到身份、版本和完整性均匹配的本地快照；无快照则启动失败。
- `local-fallback`：远端和缓存均不可用时允许使用代码默认值，仅用于本地或明确接受降级的环境。

`database.enabled` 和 `redis.enabled` 默认均为 `true`。生产使用 `fail-fast` 或 `cache-fallback`，因此 REST 的连接信息来自 Apollo YAML；业务代码不能通过进程环境覆盖连接配置。

## app-config.service.ts（配置服务）

业务代码读取配置的**唯一入口**：

```ts
constructor(private readonly config: AppConfigService) {}

execute() {
  const timeout = this.config.current.message.timeoutMs;
  if (this.config.current.message.enabled) { ... }
}
```

- `current`：同步返回当前配置快照（`Readonly<ApplicationConfig>`）。
- `startRefresh()`：按 `APOLLO_REFRESH_INTERVAL_MS` 周期刷新，校验通过才替换快照，失败保留旧值。
- `onChange()`：配置变更事件订阅（返回取消订阅函数）。
- `onApplicationShutdown()`：清理定时器，防止泄漏。

## 业务接入规则

- ✅ 业务模块通过 `AppConfigService` 读取配置。
- ❌ 业务模块不得直接调用 Apollo 客户端。
- ❌ 业务模块不得读取 `process.env`。
