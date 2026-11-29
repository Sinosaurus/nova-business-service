# Redis 适配器

Redis 默认采用 ioredis Cluster，节点来自 Apollo YAML 的 `redis.nodes`；也保留 single 模式用于特殊场景与本地兼容。

```yaml
redis:
  enabled: true
  mode: cluster
  nodes:
    - host: redis-0.redis
      port: 6379
    - host: redis-1.redis
      port: 6379
    - host: redis-2.redis
      port: 6379
  username: application
  password: replace-me
  tls: true
```

模块导出 `REDIS` token，消费者注入 `RedisClient | null`。配置禁用时返回 `null`，调用方必须明确决定降级行为；默认 REST 生产配置要求 Redis 使用非本地节点。

当前客户端在应用启动时创建，Apollo 热刷新不会原地替换连接池。节点、密码或 TLS 变更后应通过滚动重启生效。readiness 使用 `PING`；它只证明当前连接可用，不替代 Redis 集群监控、容量告警和备份策略。

```bash
pnpm --filter @nova-cbb/rest test -- redis
pnpm --filter @nova-cbb/rest test:integration
```
