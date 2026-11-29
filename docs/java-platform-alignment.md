---
title: Java 平台对齐
description: 与现有 Java 微服务平台的开发约定、映射关系与生产就绪路径。
---

# 与现有 Java 微服务平台的对齐

本模板将开发约定与现有 Java 平台保持一致，同时明确保留 Node.js 特有的实现选择。

来源：[microapps current-state notes](https://app.notion.com/p/3bb6d23e8cfe804eb3f1fbcecd26b610)。

## 映射

| Java 平台概念       | NestJS 模板对应项                                       | 决策                                  |
| ------------------- | ------------------------------------------------------- | ------------------------------------- |
| Web 模块            | 可选 `apps/web` BFF Controller、Service 和 typed client | 复杂业务启用，独立部署且不访问数据库  |
| REST 模块 / Feign   | `apps/rest` 稳定 API + `service-clients`/typed client   | 采用契约优先的网络边界                |
| 任务模块 / PowerJob | 调用领域服务的专用 worker/任务应用                      | 在第一个定时任务迁移时添加            |
| Biz / Service       | Application/Use Case + 纯 Domain                        | 简单业务轻量化，复杂业务完整分层      |
| MyBatis Plus / DAO  | Repository Port + TypeORM Adapter                       | 数据所有权只在 REST，不共享给 Web     |
| Apollo              | `ApplicationConfigModule` 和 `AppConfigService`         | 在基础设施初始化之前采纳              |
| Nacos / 服务发现    | K8s Service DNS + Apollo `baseUrl`                      | 当前可用；若公司强制 Nacos 再接适配器 |
| RocketMQ            | 实现已发布契约的消息代理适配器                          | 计划中；TCP 仅用于演示                |
| Elasticsearch       | 搜索仓储适配器                                          | 在第一个搜索用例落地时计划            |
| Redis / Redisson    | Redis 提供者；分布式锁必须使用经审批的算法/库           | 部分采纳                              |
| Caffeine LRU        | 针对不可变/热数据的进程级有界 LRU                       | 仅在具备指标和显式失效机制时添加      |
| 统一响应            | `ApiResponseInterceptor` 和异常过滤器                   | 已采纳                                |
| 存活探针/就绪探针   | `/api/health/live` 和 `/api/health/ready`               | 已采纳                                |

## 目标结构

```mermaid
flowchart TB
  Browser["前端"] --> Gateway["统一网关"]
  Service["其他微服务"] --> Gateway
  Gateway --> Rest["REST HTTP 入口"]
  Gateway -.按需.-> Web["可选 Web BFF"]
  Web -.typed HTTP client.-> Gateway
  Task["Worker / 定时任务"] --> Application["Application / Domain"]
  Rest --> Application
  subgraph Data["基础设施适配器"]
    PG[(PostgreSQL)]
    ES[(Elasticsearch)]
    Redis[(Redis)]
  end
  Application --> PG
  Application --> ES
  Application --> Redis
```

REST、消息和任务入口复用同一套 Application/Domain；启用 Web 后通过 typed HTTP client 调用 REST，不直接 import 领域服务或访问数据库。业务规则不得在 Controller、BFF、消息处理器或定时任务中重复。

Java 中 `web → biz → dao` 与 `rest → biz → dao` 通常表示两个制品打入同一份 Biz/DAO 源码。本项目默认只有 REST；需要 Web 时通过网络调用 REST，仍只有 REST 打包核心业务和 DAO。这样避免两个 Pod 同时拥有数据库和事务入口；共享的是 `contracts` 和 typed client，不是可执行 Biz/DAO。

## 生产采用前必须完成

1. 确认公司环境采用 K8s Service DNS、Service Mesh 或 Nacos 中的哪一种同步服务发现方式；事件使用公司批准的 RocketMQ/Kafka。
2. 定义与现有 Java 服务兼容的服务身份传播和授权机制。
3. 为事件消费者实现幂等性存储和死信处理。
4. 仅在特定领域的搜索仓储后添加 Elasticsearch；定义索引别名和迁移策略。
5. 将审计输出连接到现有的外部审计服务，并定义失败时的行为。
6. 添加事件循环延迟、HTTP 延迟、下游延迟、连接池、缓存命中率和消费者延迟等指标。
7. 将定时/worker 进程与 HTTP 进程分开，以便 CPU 和重试行为可以独立扩展。

## 缓存规则

- 本地缓存：有界大小、短 TTL、不可变值、可观测的命中率；不得用于跨实例正确性。
- Redis 缓存：TTL 是强制的；主动失效事件应包含版本号或时间戳。
- Elasticsearch：用于搜索和聚合，不作为数据真实来源。
- 在适当时使用负缓存、请求合并和 TTL 抖动来防止缓存穿透、击穿和雪崩。
