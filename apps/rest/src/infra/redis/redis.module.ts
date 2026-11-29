import {
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationShutdown,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Cluster, Redis } from 'ioredis';
import { AppConfigService, type ApplicationConfig } from '@nova-cbb/config';
import {
  HealthModule,
  ReadinessRegistry,
  type ReadinessCheckResult,
} from '@nova-cbb/platform-http';

export const REDIS = Symbol('REDIS');

/** Redis 客户端类型：单机模式使用 Redis，集群模式使用 Cluster */
export type RedisClient = Redis | Cluster;

export function createRedisClient(redisConfig: ApplicationConfig['redis']): RedisClient | null {
  if (!redisConfig.enabled) return null;

  const commonOptions = {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    ...(redisConfig.username ? { username: redisConfig.username } : {}),
    ...(redisConfig.password ? { password: redisConfig.password } : {}),
    ...(redisConfig.tls ? { tls: {} } : {}),
  };

  if (redisConfig.mode === 'cluster') {
    // nodes 使用 Apollo YAML 原生数组；ioredis 会负责 slot 发现和节点拓扑刷新。
    return new Cluster(redisConfig.nodes, {
      enableReadyCheck: true,
      redisOptions: commonOptions,
    });
  }

  return new Redis(redisConfig.url, commonOptions);
}

@Injectable()
export class RedisLifecycle implements OnApplicationShutdown, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisLifecycle.name);
  private unregister?: () => void;
  readonly name = 'redis';

  constructor(
    @Inject(REDIS) private readonly redis: RedisClient | null,
    private readonly readiness: ReadinessRegistry,
  ) {
    if (redis) {
      redis.on('error', (error: Error) => {
        this.logger.error(`Redis connection error: ${error.message}`, error.stack);
      });
    }
  }

  onModuleInit(): void {
    if (this.redis) this.unregister = this.readiness.register(this);
  }

  async check(): Promise<ReadinessCheckResult> {
    if (!this.redis) return { status: 'up', details: { enabled: false } };
    const response = await this.redis.ping();
    return { status: response === 'PONG' ? 'up' : 'down' };
  }

  onModuleDestroy(): void {
    this.unregister?.();
  }

  async onApplicationShutdown(): Promise<void> {
    // quit 会等待已排队命令完成，配合 Nest shutdown hooks 实现有序下线。
    if (this.redis) await this.redis.quit();
  }
}

@Module({
  imports: [HealthModule],
  providers: [
    {
      provide: REDIS,
      inject: [AppConfigService],
      useFactory: (appConfig: AppConfigService): RedisClient | null =>
        createRedisClient(appConfig.current.redis),
    },
    RedisLifecycle,
  ],
  exports: [REDIS],
})
export class RedisModule {}
