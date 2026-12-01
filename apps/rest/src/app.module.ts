import { Module } from '@nestjs/common';
import { ApplicationConfigModule, isLocalStandaloneMode } from '@nova-cbb/config';
import { StructuredLoggerModule } from '@nova-cbb/logger';
import { HttpPlatformModule } from '@nova-cbb/platform-http';
import { DatabaseModule } from './infra/database/database.module';
import { MinioModule } from './infra/minio/minio.module';
import { MqModule } from './infra/mq/mq.module';
import { RedisModule } from './infra/redis/redis.module';
import { AgentModule } from './modules/agent/agent.module';
import { BusinessModule } from './modules/business/business.module';
import { McpModule } from './modules/mcp/mcp.module';

const isLocalStandalone = isLocalStandaloneMode();

@Module({
  imports: [
    // 组合根只负责装配：平台横切能力在前，基础设施与业务/智能体/MCP 模块在后。
    ApplicationConfigModule,
    StructuredLoggerModule.forRoot(),
    HttpPlatformModule,
    ...(isLocalStandalone ? [] : [DatabaseModule, RedisModule, MinioModule, MqModule]),
    BusinessModule,
    AgentModule,
    McpModule,
  ],
})
export class AppModule {}
