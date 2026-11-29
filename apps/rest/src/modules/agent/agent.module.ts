import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MinioModule } from '../../infra/minio/minio.module';
import { BusinessModule } from '../business/business.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { PdfAgentGraph } from './graph/pdf-agent.graph';
import { LlmRouterService } from './llm/llm-router.service';
import { DocumentParserRegistry } from './pdf/document-parser.registry';
import { HttpOcrLayoutParser } from './pdf/http-ocr-layout.parser';
import { LocatorGrounder } from './pdf/locator-grounder';
import { PdfJsParser } from './pdf/pdfjs.parser';
import { PlainTextParser } from './pdf/plain-text.parser';
import { VisionEnricherService } from './pdf/vision-enricher.service';
import { DocumentExtractionResultEntity } from './persistence/document-extraction-result.entity';
import { DocumentParseBlockEntity } from './persistence/document-parse-block.entity';
import { DocumentParseRunEntity } from './persistence/document-parse-run.entity';
import { ParseRunRepository } from './persistence/parse-run.repository';

const isLocalStandalone =
  process.env.LOCAL_STANDALONE === 'true' && process.env.NODE_ENV !== 'production';

/**
 * 独立智能体模块：封装 LangChain / LangGraph 编排、DeepSeek / GLM / Gemini 路由、
 * 多格式多引擎解析注册中心（含 OCR 并排对比）、多态定位反推以及按次绑定持久化。
 */
@Module({
  imports: [
    ...(isLocalStandalone
      ? []
      : [
          TypeOrmModule.forFeature([
            DocumentParseRunEntity,
            DocumentParseBlockEntity,
            DocumentExtractionResultEntity,
          ]),
          MinioModule,
        ]),
    BusinessModule,
  ],
  controllers: [AgentController],
  providers: [
    LlmRouterService,
    LocatorGrounder,
    PdfJsParser,
    PlainTextParser,
    HttpOcrLayoutParser,
    DocumentParserRegistry,
    VisionEnricherService,
    ParseRunRepository,
    PdfAgentGraph,
    AgentService,
  ],
  exports: [AgentService, LocatorGrounder, LlmRouterService, DocumentParserRegistry],
})
export class AgentModule {}
