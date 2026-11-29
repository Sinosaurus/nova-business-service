---
title: 业务模块详解
description: modules 目录下 todos、articles、orders、service-api 模块的职责与选择指南。
---

# 业务模块（modules）

默认业务路径：`apps/rest/src/modules/`；启用 Web BFF 后的前端编排路径：`apps/web/src/modules/`。

业务模块是**业务开发者的主要工作区域**。REST 领域可依赖 `apps/rest/src/infra` 和公开 packages；Web 领域只依赖 `RestClientService`、contracts 和公开 packages。

## 目录结构

```text
modules/
  todos/            # Todo CRUD 示例（基础版）
  articles/         # 文章 CRUD 示例（分页版，推荐模板）
  orders/           # 复杂领域示例（幂等、状态机、乐观并发）
  service-api/      # 微服务通信演示
```

可选 Web 层提供对应的 `modules/todos` BFF 示例。它维护前端输入 DTO 和编排 service，通过 `apps/web/src/infra/rest-client` 调用 REST，不 import `apps/rest` 的任何代码，也不注册 TypeORM。

Web 还提供 `modules/orders` 示例，用于展示 `Idempotency-Key`、用户/链路上下文和运行时响应契约如何通过 `OrderRestClient` 传播。核心 Order 状态机只存在于 REST。

## modules/todos — Todo CRUD（基础示例）

最简单的 CRUD 教学示例：

| 文件                     | 作用                                |
| ------------------------ | ----------------------------------- |
| `todo.entity.ts`         | Todo 实体（继承 `BaseEntity`）      |
| `dto/create-todo.dto.ts` | 创建 DTO（title 必填，1-200 字符）  |
| `dto/update-todo.dto.ts` | 更新 DTO（PartialType + completed） |
| `todos.service.ts`       | CRUD 业务逻辑                       |
| `todos.controller.ts`    | REST 控制器                         |
| `todos.module.ts`        | 模块定义                            |

端点：

| 方法   | 路径             | 说明            |
| ------ | ---------------- | --------------- |
| GET    | `/api/todos`     | 查询最近 100 条 |
| GET    | `/api/todos/:id` | 按 ID 查询      |
| POST   | `/api/todos`     | 创建            |
| PATCH  | `/api/todos/:id` | 更新            |
| DELETE | `/api/todos/:id` | 删除（204）     |

## modules/articles — 文章 CRUD（推荐模板）

**业务开发推荐复制此模块**，它演示了最佳实践：

| 文件                        | 作用                                                              |
| --------------------------- | ----------------------------------------------------------------- |
| `article.entity.ts`         | 文章实体（继承 `BaseEntity`）                                     |
| `dto/create-article.dto.ts` | 创建 DTO                                                          |
| `dto/update-article.dto.ts` | 更新 DTO（PartialType）                                           |
| `dto/query-article.dto.ts`  | **分页查询 DTO**（继承 `PaginationDto` + keyword/published 过滤） |
| `articles.service.ts`       | CRUD + 分页 + 条件过滤                                            |
| `articles.controller.ts`    | REST 控制器（含 Swagger 注解）                                    |
| `articles.module.ts`        | 模块定义                                                          |

端点：

| 方法   | 路径                                                       | 说明                                                             |
| ------ | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| GET    | `/api/articles?page=1&limit=20&keyword=xxx&published=true` | **分页查询**（返回 `{ items, total, page, limit, totalPages }`） |
| GET    | `/api/articles/:id`                                        | 按 ID 查询                                                       |
| POST   | `/api/articles`                                            | 创建                                                             |
| PATCH  | `/api/articles/:id`                                        | 更新                                                             |
| DELETE | `/api/articles/:id`                                        | 删除（204）                                                      |

分页响应示例：

```json
{
  "code": 200,
  "message": "success",
  "data": {
    "items": [{ "id": "...", "title": "..." }],
    "total": 42,
    "page": 1,
    "limit": 20,
    "totalPages": 3
  }
}
```

## modules/service-api — 微服务 API 示例

`service-api` 展示 REST 如何向其他微服务提供版本化 API，并演示调用独立 Message 微服务：

| 文件                        | 作用                                          |
| --------------------------- | --------------------------------------------- |
| `service-api.controller.ts` | `/api/service/v1/*` 的稳定微服务入口          |
| `service-api.service.ts`    | 业务编排、`AppLogger` 与 Message typed client |
| `dto/send-message.dto.ts`   | 消息调用输入校验                              |

Web 通过 `TodoRestClient` 调用同一套 Todo API。完整代码链路和调用示例见[服务调用示例](../service-communication-demo.md)。

## modules/orders — 复杂领域标准示例

Order 不采用平铺的 Controller/Service/Entity，而使用 `interfaces → application → domain ← infrastructure`。它覆盖：

- 纯 TypeScript 聚合和状态机。
- Repository Port 与 TypeORM Adapter。
- `Idempotency-Key`、并发插入竞争和数据库唯一约束。
- `expectedVersion` compare-and-set 乐观并发。
- Zod 跨进程契约和 Web typed client。
- 400、404、409、422、非法上游响应等边界测试。

详细目录、curl 示例和选型规则见[业务开发与分层示例](./business-development.md)。

## 新增业务模块的标准流程

1. **创建目录**：`modules/<domain>/`。
2. **选择复杂度**：普通 CRUD 使用 Service；存在状态机、幂等、事务或多入口时使用 Order 示例的完整分层。

3. **创建实体**：轻量场景的 `<entity>.entity.ts` 可继承 `BaseEntity`。

```ts
@Entity({ name: 'articles' })
export class ArticleEntity extends BaseEntity {
  @Column({ length: 200 }) title!: string;
}
```

4. **创建 DTO**：`dto/create-<entity>.dto.ts`（class-validator + ApiProperty）、`dto/update-<entity>.dto.ts`（PartialType）、`dto/query-<entity>.dto.ts`（继承 PaginationDto）。

5. **创建服务**：轻量场景可注入 TypeORM Repository；复杂场景由 Application 依赖 Repository Port。

6. **创建控制器**：定义 REST 路由，使用 `@CurrentUser()` 获取 Sirius 已认证的操作人。

7. **创建模块**：`<entities>.module.ts`。

```ts
@Module({
  imports: [TypeOrmModule.forFeature([ArticleEntity])],
  controllers: [ArticlesController],
  providers: [ArticlesService],
})
export class ArticlesModule {}
```

8. **注册模块和 migration**：在 `app.module.ts` 注册；新增表必须增加 migration 和集成测试。
9. **提交前验证**：运行 `pnpm check && pnpm test:e2e && pnpm docs:build`。

## 业务开发 DO / DON'T

| ✅ DO                                     | ❌ DON'T                            |
| ----------------------------------------- | ----------------------------------- |
| 在 service 中注入 `@InjectRepository()`   | 在 controller 中直接操作 repository |
| 使用 `@CurrentUser()` 获取操作人          | 从 `request.headers` 手动解析用户   |
| 通过 `AppConfigService` 读配置            | 直接读 `process.env`                |
| 用 `@Inject(REDIS)` 注入 Redis            | `new Redis(...)` 自行创建连接       |
| 用 class-validator + ApiProperty 定义 DTO | 用裸 interface 定义 DTO             |
| `findOne` 找不到时抛 `NotFoundException`  | 返回 null 让 controller 判断        |
| 跨服务消息定义放 `packages/contracts`     | 在业务模块硬编码 pattern 字符串     |
| Web 通过 `RestClientService` 调 REST      | Web import REST service/entity      |

CI 架构门禁还会拒绝：Domain/Application 直接依赖 NestJS、TypeORM、Express 或外层 Adapter；业务 package 深路径导入；以及未批准的 `@Global()`。配置与日志之外的模块必须显式声明 imports。
