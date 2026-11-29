---
title: 企业级生产就绪审查与治理清单
description: 项目架构、Spring 对标、开源实践差距、生产风险和分阶段验收标准。
---

# 企业级生产就绪审查与治理清单

> 首次审查基线：2026-08-25；最新验证：2026-08-27。本文明确区分“治理前历史基线”和“当前实现”，避免历史问题被误读为现状。生产采用还必须完成公司环境的 Sirius、网络、TLS、发布和观测演练。

## 结论

### 当前评估

治理前约 5.5～6/10 的历史基线已被当前实现替代；旧数据保留在 Git 历史中。以下评分对应当前代码：

| 维度                |   评分 | 当前依据                                                                                                    |
| ------------------- | -----: | ----------------------------------------------------------------------------------------------------------- |
| Web/REST 运行边界   |   9/10 | REST 默认独立部署并服务前端/微服务；Web 是可选 BFF，启用后只通过 typed client 调 REST                       |
| packages 公共能力   | 8.5/10 | config、logger、observability、platform-http、service-clients、contracts 单向依赖，并有自动架构门禁         |
| 业务模块分层        |   8/10 | Todo/Article 提供轻量示例；Order 提供 Application、Domain、Repository Port 和 Adapter 完整示例              |
| 配置体系            |   9/10 | Apollo 顺序覆盖、YAML 转 JSON、任意 `common_`、strict 校验、缓存和刷新回滚                                  |
| 服务间调用          |   7/10 | typed client、超时、错误分类、响应校验、上下文/Trace/幂等传播；熔断与隔离尚未实现                           |
| 可观测性            |   7/10 | 结构化脱敏日志、异步请求上下文、依赖 readiness、可选 OTLP traces/metrics；仍需平台侧 SLO/告警               |
| 测试与质量门禁      |   9/10 | unit、contract、architecture、component、E2E、真实 PostgreSQL/Redis、docs、audit                            |
| 安全与供应链        | 7.5/10 | Sirius、日志脱敏、生产配置校验、全依赖 audit、Actions SHA 固定；SBOM、签名和镜像扫描仍需接入                |
| Kubernetes 生产基线 | 8.5/10 | REST 基础清单、可选 Web overlay、PDB、HPA、收紧 NetworkPolicy、migration Job 和自动基线检查；需真实集群演练 |

当前代码已经形成企业业务开发和部署基线；生产上线结论仍取决于公司环境的 Sirius、网络、TLS、监控、消息可靠性和发布演练。

## 本轮治理落地情况

本轮已由配置、服务治理、企业测试三个并行子任务完成实现，并由主线程统一整合。已经落地：

- Apollo YAML 在 namespace 顺序合并后统一转换为应用消费 JSON；支持任意连续 `common_` 前缀，canonical key 优先，并对顶层和每个 section 执行 strict 校验。
- 配置 Schema 升级至 v6；身份配置移除运行模式并支持可配置网关 Header；生产强制启用 Apollo、禁止本地默认值兜底，并拒绝明显默认数据库/MinIO 凭据与本地 Redis 端点，刷新失败保留最后一次合法配置。
- PostgreSQL 与 Redis 默认启用；Redis 默认 cluster 并直接消费 Apollo YAML 的 `{ host, port }[]`，旧 properties 字符串仅用于滚动兼容。本地 Compose 提供单节点开发 Cluster。
- PostgreSQL database 创建被明确列为环境侧 P0 待办，发布顺序固定为 provisioning → migration Job → REST Deployment，应用 Pod 不持有高权限建库职责。
- Logger 对真实 Pino 输出做敏感字段测试，并覆盖常见请求对象命名和多层嵌套字段。
- Feign 风格客户端统一请求上下文、W3C trace 头、超时与错误分类、响应 Schema 校验、幂等键和受保护 Header；非幂等调用不自动重试。
- 审计调用不再透传终端用户 bearer，审计失败不会破坏主业务；同步身份优先消费可信网关 Header，仅全部缺失时回退 Sirius，本项目不重复建设 RBAC/ABAC。
- Readiness 已支持可扩展 contributor，并接入 Apollo、PostgreSQL、Redis、MinIO；Apollo 本地兜底和刷新降级会反映在状态中。
- 应用 Pod 已关闭自动 migration；提供独立 DataSource、`InitialSchema` 与 `Orders` migration、生成/执行/回滚/查看脚本和 Kubernetes migration Job，并在真实 PostgreSQL 17 中完成 up/down/up 演练。
- 增加 REST HTTP component、Web → REST component、配置刷新回滚、日志防泄漏、客户端故障边界、DB/Redis readiness、真实 PostgreSQL/Redis integration 和架构规则测试。
- CI 增加并发取消、超时、架构自测与仓库扫描、E2E、文档构建和官方 registry 的生产依赖 high 漏洞门禁。
- 增加 Order 复杂领域标准实现：纯 Domain、Application、Repository Port/TypeORM Adapter、请求幂等、数据库唯一约束、乐观并发和 Web typed client；真实 PostgreSQL 与 HTTP component tests 覆盖竞争和错误边界。
- Kubernetes 增加滚动发布、startupProbe、优雅终止、拓扑分散、ServiceAccount、PDB、HPA、migration Job，并提供需要按集群标签调整的 NetworkPolicy 示例。
- 新增独立 observability package，通过生产预加载器输出 OTLP traces/metrics；默认关闭以兼容无 Collector 的离线环境。
- 业务日志通过 AsyncLocalStorage 自动继承 requestId、可信 actor/tenant 和 traceId，作用类似 Java MDC。
- MinIO readiness 校验配置 bucket；Kubernetes 门禁拒绝不安全 Deployment 和过宽可信 namespace egress。
- CI 第三方 Actions 固定到完整 commit SHA，同时生成 Compodoc、构建 REST/Web 生产镜像并审计全部依赖。

仍属于生产采用阻断项：Sirius 在生产环境的联调与故障演练、公司 Collector/Dashboard/SLO/告警验收、事务 Outbox 与消息可靠性、OpenAPI 兼容性门禁、镜像扫描/SBOM/签名，以及基于真实集群流量的 NetworkPolicy 与发布演练。

## 本轮验证记录

2026-08-27 完成最新验证：

- `pnpm check`：format、lint、typecheck、239 个单元/契约测试和 8 个 workspace 构建全部通过。
- `pnpm test:coverage`：7 个 Jest workspace 的核心可执行逻辑均通过 statements/lines/functions 80%、branches 75% 门禁；声明性 Module、Controller、DTO、Entity 由 typecheck、component/E2E 或 integration tests 负责。
- 架构规则：规则自身 3 个测试和全仓依赖扫描通过。
- `pnpm test:e2e`：REST 11 个、Web 6 个 smoke/component 场景全部通过。
- `pnpm docs:build` 和 `pnpm docs:code`：VitePress 以及 REST/Web 两套 Compodoc 构建通过。
- 全依赖审计：官方 npm registry 下 high/critical 为 0；尚有 1 个 moderate，CI 按 high 阈值阻断。
- 生产镜像：REST/Web 均以 Node 22.22.3、非 root 用户构建通过，并在镜像内验证 `@nova-cbb/observability/register` 可预加载。
- Kubernetes：8 份 YAML 资产、16 个 YAML document 全部可解析，`git diff --check` 通过。
- PostgreSQL 17：`InitialSchema`、`Orders` 两个 migration 均可识别并执行；验证真实 ORM 读写、事务回滚、Order 幂等唯一约束和乐观并发。
- PostgreSQL/Redis integration 共 5 个场景通过；Redis 验证连接和原子幂等键。

上述真实依赖验证已进入 CI；生产发布前仍需要在公司数据库参数、TLS 和最小权限迁移账号下完成环境演练。

## 当前合理的架构决策

- `apps/rest` 默认独立服务前端与其他微服务，负责事务和 PostgreSQL、Redis、MinIO 等基础设施访问。
- `apps/web` 是按业务复杂度启用的可选 BFF，只负责页面模型、渠道策略和聚合编排。
- Web 启用后与 REST 保持独立进程、镜像、Deployment 和 Apollo AppId，只通过网络契约通信。
- `config`、`logger`、`observability`、`platform-http`、`service-clients`、`contracts` 已从应用中抽离。
- packages 没有反向依赖 `apps/*`，Web 与 REST 也没有直接互相 import。
- 已具备 Zod 配置校验、结构化日志、请求 ID、统一异常/响应、Helmet、限流、健康端点和基础容器安全配置。

## 目标依赖方向

```mermaid
flowchart TB
  WebHttp[Web HTTP Adapter] --> WebApp[Web Application]
  WebApp --> RestPort[REST Client Port]
  RestAdapter[REST HTTP Client Adapter] --> RestPort

  RestHttp[REST HTTP Adapter] --> App[Application Use Cases]
  InternalHttp[Internal Service API Adapter] --> App
  Worker[Message / Job Adapter] --> App
  App --> Domain[Domain]
  App --> RepositoryPort[Repository Port]
  Persistence[TypeORM Adapter] --> RepositoryPort

  Config[config] --> Apps[apps]
  Observability[logger / metrics / tracing] --> Apps
  HttpPlatform[HTTP platform] --> Apps
  Clients[service clients] --> Apps
```

约束：Domain 不依赖 NestJS、TypeORM、HTTP 或 Apollo；Application 只依赖领域模型和 Port；具体数据库与下游调用位于 Adapter。

## 治理项与剩余生产工作

### 1. 生产依赖安全

治理前 `js-yaml@4.1.0` 命中过高危漏洞。当前依赖已升级，CI 通过官方 npm registry 对全部依赖执行 high 级别 audit；当前 high/critical 为 0，仍有 1 个 moderate 需要持续跟踪。镜像扫描、SBOM、签名和许可证策略仍需在公司交付链路接入。

验收标准：

- 升级至无已知对应漏洞的版本，当前最低为 `4.3.1`。
- CI 使用官方或公司具备 audit API 的安全源执行生产依赖审计。
- 增加 Dependabot/Renovate、镜像扫描、SBOM 和许可证检查。
- 高危或严重漏洞不得进入主分支和生产镜像。

### 2. 配置严格性与 Apollo 兼容

治理前发现过以下行为，当前均已有自动测试防回归：

- `common_common_pg` 只会移除一次前缀，最终无法覆盖 `database`。
- `database.poolMxa` 等未知键会被静默删除并回退默认值。
- 生产环境可能使用明显默认数据库或 MinIO 凭据。
- 数据库、Redis、MinIO、Logger 和 CORS 只在启动时读取配置；客户端按请求读取最新配置，刷新语义不一致。

验收标准：

- 支持任意连续数量的 `common_` 前缀，并在归一化后执行安全键校验。
- 顶层和 section Schema 均拒绝未知键。
- 生产环境对默认数据库和对象存储凭据 fail-fast。
- 每个配置项标记为“动态生效”或“重启生效”，文档和运行行为一致。
- 缓存中的 resolved config 与应用消费对象保持一致，缓存身份、版本、时效和完整性校验继续保留。

### 3. 日志与敏感信息

当前 Logger 同时覆盖 `req`、`request`、`httpRequest`、`httpResponse` 和多层嵌套敏感字段，并通过真实 Pino JSON 输出测试验证。后续新增日志字段时仍需保持负向测试。

验收标准：

- Authorization、Cookie、password、token、secret、accessKey、secretKey 在实际 JSON 日志中均不可见。
- 通过真实 Pino 输出测试验证，而非仅断言配置对象。
- 所有日志自动带 service、environment、context、requestId/traceId。
- 禁止业务代码使用 `console.log/error`，仅启动 Logger 不可用时允许最后兜底。

### 4. 数据库迁移与事务

当前生产 Pod 固定 `migrationsRun=false`，仓库提供独立 DataSource、migration 脚本和单次 Kubernetes Job；CI 在 PostgreSQL 17 验证 migration。尚未提供 Transactional Outbox 示例，关键消息一致性仍是后续治理项。

验收标准：

- 提供独立 DataSource、migration 生成/执行/回滚/查看脚本。
- 应用 Pod 不自动迁移；发布阶段由单次 Kubernetes Job 执行。
- migration 失败必须阻断发布。
- CI 在真实 PostgreSQL 中验证从上一 schema 升级到当前 schema。
- 建立事务模板、隔离级别约定和 Transactional Outbox 示例。

### 5. Sirius 统一认证边界

Authentication 使用统一身份解析链。当前服务没有业务权限校验需求，因此不在本框架重复建设 Roles、Permissions、RBAC 或 ABAC；完整网关身份直接建立 Principal，全部身份 Header 缺失时才把 bearer token 交给 Sirius。

验收标准：

- 生产网关必须删除外部同名身份 Header 后注入可信用户信息，REST Pod 只允许网关访问。
- 完整网关身份优先；部分、重复或非法 Header 直接拒绝，不能降级到 Token。
- 网关身份全部缺失时才调用 Sirius；异步任务可显式调用 `resolveFromToken()`，定时任务使用 System Actor。
- Sirius 401/403、超时、网络故障和非法响应必须映射为安全且可观测的应用错误。
- 审计/消息服务使用服务凭据或 mTLS，不传播不必要的终端用户 bearer token。
- 若未来出现业务授权需求，应由具体业务模块按 Sirius 提供的标准能力接入，而不是在公共框架预置权限模型。

### 6. Feign 风格客户端治理

现有 typed client 已有超时、requestId 和统一错误，但与 Spring Cloud OpenFeign 的生产能力仍有差距。

验收标准：

- 统一 request/trace/service identity 拦截器和错误解码器。
- 仅对明确幂等请求实施有限重试和退避抖动。
- 提供 Circuit Breaker、并发隔离、超时和连接池策略。
- 提供 HTTP 客户端延迟、错误率、超时、熔断状态指标和 trace span。
- 明确使用 Kubernetes Service DNS、Service Mesh 或 Nacos 中的一种服务发现方案。
- Web REST Client 与公共传输内核复用，避免两套行为漂移。

### 7. 审计和消息可靠性

当前普通 HTTP 审计采用 best-effort，失败记录告警但不破坏主业务；合规审计和关键消息仍需结合公司 MQ 落地 Transactional Outbox、消费幂等和死信治理。

验收标准：

- 合规审计和关键消息使用 Transactional Outbox + MQ。
- 消费端具备幂等键、重试、死信、积压指标和告警。
- 明确事件的 fail-open/fail-closed 策略。
- 审计事件使用业务语义 action/resource，而不只记录 HTTP method/path。

### 8. 可观测性与健康检查

当前 readiness 已通过 contributor 覆盖 PostgreSQL、Redis、MinIO 和 Apollo 配置状态；独立 observability package 可在生产进程加载前注册 OpenTelemetry 精选插桩并通过 OTLP 输出 traces/metrics。剩余工作是公司 Collector 容量与高可用验收、SLO、Dashboard、告警和 Runbook。

验收标准：

- liveness 只判断进程是否可继续工作。
- readiness 检查本应用必须依赖，非关键依赖降级而不是误杀 Pod。
- [x] 接入 OpenTelemetry 精选插桩，覆盖 inbound/outbound HTTP、NestJS、PostgreSQL、Redis、Pino 和 Node runtime。
- 输出 HTTP RED 指标、Node.js Event Loop、连接池、Apollo 刷新、下游调用和业务关键指标。
- 建立 SLO、Dashboard、告警和 Runbook。

### 9. 测试与 CI 门禁

当前保留依赖无关的 bootstrap smoke，并增加 REST HTTP component、Web → REST component、运行时契约和真实 PostgreSQL/Redis integration；Order 额外覆盖幂等、并发、状态冲突和非法响应。

验收标准：

- 保留快速 smoke，并增加真实 PostgreSQL/Redis 环境的 component/integration tests。
- 覆盖 Sirius 认证、统一响应、校验、CRUD、事务回滚、下游超时/4xx/5xx、Apollo 刷新与缓存；当前不预置业务权限模型。
- 增加 Web → REST 和 OpenAPI/事件契约测试。
- 增加配置、日志和安全负向测试。
- CI 执行 format、lint、typecheck、unit、integration、E2E、docs、OpenAPI diff、audit 和镜像扫描。
- [x] 设置核心可执行逻辑覆盖率阈值和架构依赖规则。

### 10. Kubernetes 高可用与发布

验收标准：

- Deployment 配置 rollingUpdate、startupProbe、termination grace 和 preStop。
- 每个实际部署的双副本应用提供 PodDisruptionBudget 和 topology spread/anti-affinity。
- 根据指标提供 HPA。
- 默认只允许统一网关 → REST、REST → 必要依赖；启用 Web 后再应用对应 overlay 网络策略。
- 使用独立 ServiceAccount，并关闭不必要的 API token 自动挂载。
- 镜像使用 digest、生成 SBOM 并签名。
- Apollo cache 明确采用持久化、预热或 fail-fast 策略，不能把临时目录误认为跨 Pod 的持久缓存。

## 与 Spring 企业体系的能力映射

| Spring 能力                | 当前实现                     | 治理目标                                      |
| -------------------------- | ---------------------------- | --------------------------------------------- |
| `@ConfigurationProperties` | Zod + Apollo                 | strict、分应用 Schema、生产约束、刷新语义     |
| Spring Security            | Sirius + AuthGuard           | 统一 Principal 和认证故障边界；按业务需要扩展 |
| OpenFeign                  | typed clients                | 拦截器、错误解码、熔断、指标、发现和契约      |
| Actuator                   | health endpoints             | 依赖健康、指标、配置状态和安全管理端点        |
| Micrometer / Tracing       | OTLP + Pino MDC-like context | 公司 Collector、Dashboard、SLO 与告警验收     |
| `@Transactional`           | TypeORM Repository           | 事务模板、隔离策略、Outbox                    |
| Flyway/Liquibase           | TypeORM migrations           | 独立 DataSource、CI 验证、发布 Job            |
| Spring Cloud Contract      | Zod + OpenAPI                | 运行时 Schema 已有；补充兼容性 diff 门禁      |
| MDC                        | 请求日志上下文               | AsyncLocalStorage request/actor/trace context |
| ArchUnit                   | 架构检查脚本                 | 已门禁跨应用、反向依赖和核心层框架耦合        |

## 与高星项目及业界实践的差距

### brocoders/nestjs-boilerplate

本项目的 REST 默认运行时、可选 Web BFF 和 Apollo 更符合渐进式业务演进；migration、真实 integration/E2E、OTLP、Docker/CI 和安全配置已有基线，主要差距转为 seed、可观测平台验收、OpenAPI diff 和供应链签名。

### Sairyss/domain-driven-hexagon

该项目强调领域核心与框架隔离、Application Port、Persistence Mapper 和架构规则。本项目已用 Order 提供对应标准示例，同时保留 Todo/Article 轻量模式，避免所有 CRUD 机械 DDD 化。

### Node.js Best Practices

主要差距是生产级监控/APM、依赖和镜像安全扫描、生产相似 E2E、故障路径测试、Event Loop 指标、优雅退出验证和零停机发布门禁。

## 业务模块分层规则

简单 CRUD 可使用：

```text
Controller → Application Service → Repository
```

满足任一条件时升级为领域分层：

- 存在需要保护的不变量或状态机。
- 一个用例涉及多个实体、仓储或外部系统。
- 需要明确事务、幂等、补偿或领域事件。
- 同一用例被 HTTP、消息、任务等多个入口复用。

推荐结构：

```text
modules/<domain>
├── domain
├── application
│   ├── ports
│   └── use-cases
├── infrastructure
│   └── persistence
├── interfaces
│   ├── web
│   └── service-api
└── <domain>.module.ts
```

控制器不得返回 TypeORM Entity；Application 不得直接依赖 TypeORM Repository；Domain 不得 import NestJS、HTTP、Apollo 或数据库驱动。

## 分阶段治理计划

### 阶段 A：上线阻断修复

- [ ] 由目标环境 DBA/IaC 预创建 PostgreSQL database、账号与权限，并完成 migration → deploy 演练（环境侧待办）
- [x] 修复依赖漏洞并加入 audit 门禁
- [x] 修复多重 `common_`、unknown key 和 production fail-fast
- [x] 修复日志敏感信息脱敏并补充真实输出测试
- [x] 建立 migration DataSource、脚本和 Kubernetes Job
- [x] 明确 Sirius 统一 Authentication 边界并移除审计 bearer 透传
- [x] 增强 readiness 和基础 metrics/tracing（平台侧 Dashboard/SLO/告警仍需公司环境验收）
- [x] 建立 HTTP component 与真实 PostgreSQL/Redis integration tests

### 阶段 B：长期维护边界

- [ ] 将 persistence 能力移出 `platform-http`
- [x] 减少 Global Module，除配置和日志外改为显式 imports
- [x] 建立 AsyncLocalStorage RequestContext
- [x] 统一公共 HTTP 传输内核
- [ ] contracts 升级为运行时 Schema/OpenAPI 生成客户端（运行时 Schema 已完成）
- [x] 引入 Node 版 ArchUnit 依赖规则
- [x] 提供复杂 Order 领域的标准分层示例（状态机、幂等、乐观并发、Repository Port）

### 阶段 C：微服务治理与交付

- [ ] Circuit Breaker、Bulkhead 和幂等重试
- [ ] Transactional Outbox、MQ、死信和消费幂等
- [ ] SLO、Dashboard、告警和 Runbook
- [ ] PDB、HPA、NetworkPolicy、灰度和自动回滚（前三项已有基线，需集群适配与演练）
- [ ] SBOM、镜像签名和供应链策略

## 生产就绪门禁

发布前必须同时满足：

1. `pnpm check`、E2E、文档构建、OpenAPI diff 和生产依赖审计通过。
2. 数据库 migration 在生产相似 PostgreSQL 中完成升级和回滚演练。
3. 关键 API 的正常、拒绝、超时、下游故障和事务回滚场景均有自动测试。
4. 日志中不存在 token、cookie、密码和基础设施密钥。
5. 关键调用具备 metrics、trace、timeout、告警和 Runbook。
6. K8s PDB、NetworkPolicy、资源、探针和优雅终止通过演练。
7. 安全、架构和运维责任人完成上线评审。
