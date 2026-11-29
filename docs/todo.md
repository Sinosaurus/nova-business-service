---
title: 生产落地待办
description: 必须由企业平台、DBA 和交付流水线完成的环境侧工作。
---

# 生产落地待办

此清单记录无法由应用仓库安全代办、但上线前必须闭环的企业环境工作。勾选状态应由目标环境的交付负责人维护，不能因为代码测试通过而默认完成。

## P0：首次发布前创建 PostgreSQL database

- [ ] 由 DBA 或 IaC 创建目标 PostgreSQL 实例/database，不在应用启动逻辑中执行 `CREATE DATABASE`。
- [ ] 创建独立的 owner、migration 账号与低权限运行账号；运行账号无 `CREATEDB` 和 DDL 权限。
- [ ] 将 REST 运行连接发布到 Apollo YAML 的 `common_pg`/`database`，不要放进 `.env` 或应用 Pod Secret 环境变量。
- [ ] 将 migration 连接凭据写入发布专用 Secret `microservices-rest-migration`，只挂载给一次性 migration Job。
- [ ] 在生产相似环境验证固定顺序：database provisioning → migration Job → REST Deployment。
- [ ] 验证 migration 失败会阻断 Deployment，且回滚/恢复 Runbook 已评审。

验收证据至少包括 IaC/DBA 工单、角色权限清单、migration 执行记录和一次失败阻断演练。仓库不提供通用自动建库 SQL，因为云数据库、公司数据库平台、owner 策略和审计要求并不相同。

## P0：基础设施与配置

- [ ] 为每套环境发布 Apollo `common-infrastructure.yml`，确认 PostgreSQL 与 Redis 配置通过 Schema 校验。
- [ ] Redis 提供生产级多节点 cluster 和访问控制；Apollo `redis.nodes` 使用 `{ host, port }[]`。
- [ ] Apollo、PostgreSQL、Redis、Sirius、OTLP Collector 的 NetworkPolicy/DNS/TLS 在真实集群完成演练。
- [ ] Apollo cache 的持久化、预热或 fail-fast 策略已由平台团队确认。

## P1：组织级生产能力

- [ ] 建立服务 SLO、Dashboard、告警和 Runbook。
- [ ] 接入镜像扫描、SBOM、签名和许可证策略。
- [ ] 对关键消息落地 Transactional Outbox、消费幂等、重试和死信治理。
- [ ] 建立 OpenAPI 兼容性 diff 门禁和灰度/自动回滚演练。

完整架构风险与验收标准见[企业级生产就绪审查](/enterprise-readiness-review)。
