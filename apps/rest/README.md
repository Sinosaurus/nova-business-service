# REST 应用

`@nova-cbb/rest` 是默认部署的业务 API。它既可供前端经网关调用，也可供其他微服务调用；即使不启用 `apps/web`，该应用也必须能够独立运行。

## 职责边界

- `src/modules`：REST 业务模块。简单业务可使用 Controller/Service/Entity，复杂业务应拆为 Interfaces/Application/Domain/Infrastructure。
- `src/infra`：PostgreSQL、Redis、MinIO 等仅 REST 使用的基础设施适配器。
- `src/app.module.ts`：应用组合根，只负责装配模块，不承载业务逻辑。
- `src/main.ts`：HTTP 引导入口，统一启用日志、安全头、校验、CORS、OpenAPI 和优雅关闭。

REST 不得依赖 `apps/web`。可复用的稳定契约和平台能力分别放入 `packages/contracts` 与其他 `packages/*`，具体业务规则仍留在本应用。

## 启动与配置

```bash
# 默认入口：http://localhost:3000/api
pnpm dev:rest

# 构建并按生产方式启动
pnpm --filter @nova-cbb/rest build
pnpm start:rest
```

应用配置来自 Apollo，默认 AppId 为 `microservices-rest`。推荐 namespace 顺序如下，后面的 namespace 覆盖前面的同名配置：

```text
common-infrastructure.yml,common-platform-services.yml,microservices-rest.yml
```

PostgreSQL 与 Redis 默认启用。生产环境的 database 必须由 DBA/IaC 预先创建，schema migration 由发布 Job 单次执行，应用 Pod 不自动执行 migration。配置模板和限制见[配置指南](../../docs/configuration.md)与[基础设施模块指南](../../docs/guide/infra-modules.md)。

## 身份与接口

请求通常经过统一网关。完整的网关身份 Header 优先建立当前用户；身份 Header 全部缺失时，服务会使用 Bearer Token 调用 Sirius 获取用户。业务 Controller 使用 `@CurrentUser()` 消费身份，不自行解析 Header 或 Token。

- `service/v1/*`：稳定的服务 API，可供微服务或 Web BFF 调用。
- `/health/live`：进程存活探针。
- `/health/ready`：Apollo、PostgreSQL、Redis、MinIO 就绪探针。
- 非生产环境 `/docs`：Swagger UI。

## 验证

```bash
pnpm --filter @nova-cbb/rest test
pnpm --filter @nova-cbb/rest test:integration
pnpm --filter @nova-cbb/rest test:e2e
pnpm --filter @nova-cbb/rest typecheck
```

新增测试应放在被测代码附近的 `__tests__`。数据库或 Redis 集成测试必须显式使用测试实例，不得连接共享生产资源。

进一步阅读：[业务开发](../../docs/guide/business-development.md)、[身份解析](../../docs/guide/identity-resolution.md)、[部署说明](../../deploy/k8s/README.md)。
