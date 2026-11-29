import { Injectable, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfigService, BOOTSTRAP_CONFIG, type BootstrapConfig } from '@nova-cbb/config';
import {
  HealthModule,
  ReadinessRegistry,
  type ReadinessCheckResult,
} from '@nova-cbb/platform-http';
import { DataSource } from 'typeorm';

@Injectable()
export class DatabaseReadinessContributor implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  readonly name = 'postgres';

  constructor(
    private readonly dataSource: DataSource,
    private readonly readiness: ReadinessRegistry,
  ) {}

  onModuleInit(): void {
    this.unregister = this.readiness.register(this);
  }

  async check(): Promise<ReadinessCheckResult> {
    if (!this.dataSource.isInitialized) return { status: 'down' };
    await this.dataSource.query('SELECT 1');
    return { status: 'up' };
  }

  onModuleDestroy(): void {
    this.unregister?.();
  }
}

@Module({
  imports: [
    HealthModule,
    TypeOrmModule.forRootAsync({
      inject: [AppConfigService, BOOTSTRAP_CONFIG],
      useFactory: (appConfig: AppConfigService, bootstrap: BootstrapConfig) => {
        if (!appConfig.current.database.enabled) {
          throw new Error('The REST application requires database.enabled=true');
        }

        return {
          type: 'postgres' as const,
          url: appConfig.current.database.url,
          ssl: appConfig.current.database.ssl ? { rejectUnauthorized: true } : false,
          extra: { max: appConfig.current.database.poolMax, connectionTimeoutMillis: 3_000 },
          autoLoadEntities: true,
          synchronize: bootstrap.NODE_ENV !== 'production',
          // 生产 migration 由发布 Job 单次执行，绝不能让每个 Pod 并发改 schema。
          migrationsRun: false,
          retryAttempts: 5,
          retryDelay: 3_000,
        };
      },
    }),
  ],
  providers: [DatabaseReadinessContributor],
})
/** REST PostgreSQL 组合模块；database 必须在应用发布前由 DBA/IaC 创建。 */
export class DatabaseModule {}
