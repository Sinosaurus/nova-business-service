---
layout: home

hero:
  name: Microservices
  text: NestJS 企业级微服务模板
  tagline: 离线友好的 NestJS 企业级微服务模板，适用于内部二次开发。分层清晰、配置驱动、生产就绪。
  image:
    src: /assets/nestjs-logo.png
    alt: NestJS
  actions:
    - theme: brand
      text: 模块详解
      link: /guide/modules-overview
    - theme: alt
      text: 接入配置流程
      link: /guide/onboarding
    - theme: alt
      text: 架构说明
      link: /architecture

features:
  - icon: 🧱
    title: 分层架构
    details: common / config / infra / modules / health 五层边界清晰，依赖方向严格单向，业务开发者只需关注 modules 目录。
  - icon: ⚙️
    title: 配置驱动
    details: Apollo Config Service 集成 + Zod 类型化校验 + 本地快照缓存，配置变更可灰度可回滚。
  - icon: 🔗
    title: 微服务通信
    details: REST 对外 API、Web 调 REST，以及 Feign 风格 Auth/Audit/Message 强类型客户端示例。
  - icon: 🛡️
    title: 生产就绪
    details: 远程认证与审计、全局校验、限流、健康探针、非 root Docker 镜像、Kubernetes 部署清单。
  - icon: 📦
    title: 离线交付
    details: 完整的多阶段 Docker 构建、OCI 镜像导出、离线 pnpm store，适配隔离网络环境交付。
  - icon: 🚀
    title: 开箱即用
    details: Todo / Articles 轻量 CRUD、Order 领域分层与幂等并发示例，一条 pnpm check 完成质量门禁。
---

## 文档导航

- [模块总览](/guide/modules-overview) — 各层模块职责一览
- [企业级生产就绪治理](/enterprise-readiness-review) — 架构审查、风险优先级与验收门禁
- [通用层（common）](/guide/common-module) — 认证、审计、日志、分页、实体基类
- [配置层（config）](/guide/config-module) — Apollo 集成与类型化配置
- [基础设施（infra）](/guide/infra-modules) — 数据库、Redis、MinIO
- [服务调用示例](/service-communication-demo) — REST 对外 API、Web 调 REST、平台服务客户端
- [健康检查（health）](/guide/health-module) — Kubernetes 存活/就绪探针
- [业务模块（modules）](/guide/business-modules) — CRUD 示例与新增业务指南
- [业务开发与分层示例](/guide/business-development) — 从简单 CRUD 到领域状态机、幂等和乐观并发
- [接入配置流程](/guide/onboarding) — 从环境准备到生产接入的完整流程
