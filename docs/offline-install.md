---
title: 离线安装
description: 在隔离网络环境下的依赖、镜像与 SBOM 交付指南。
---

# 离线安装

在一台具有相同操作系统和 CPU 架构的联网预发布机器上执行：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm fetch
pnpm store path
docker buildx build --platform linux/amd64,linux/arm64 --output type=oci,dest=microservices.oci .
```

通过经审批的介质传输代码仓库、pnpm store 和 OCI 归档。在 `.npmrc` 中配置内部 npm registry，然后运行：

```bash
pnpm install --offline --frozen-lockfile
docker load --input microservices.oci
```

固定并镜像 `docker-compose.yml` 和 Kubernetes manifests 中引用的所有镜像。部署前生成 SBOM 并运行组织的离线镜像扫描器。

锁文件同时包含 Compodoc 和 OpenTelemetry 精选插桩/OTLP 依赖，内部 npm 制品库必须完整同步其传递依赖。
应用运行时不访问 npm 或公网；`OTEL_ENABLED=false` 时也不会连接 Collector。需要启用遥测时，还必须把经审批的
OpenTelemetry Collector 镜像、配置和后端证书纳入同一套离线制品清单。
