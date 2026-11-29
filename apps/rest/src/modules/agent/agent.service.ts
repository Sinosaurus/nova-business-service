import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { AppConfigService } from '@nova-cbb/config';
import type { Client as MinioClient } from 'minio';
import { randomUUID } from 'node:crypto';
import { MINIO } from '../../infra/minio/minio.module';
import { PdfAgentGraph } from './graph/pdf-agent.graph';
import { DocumentParserRegistry } from './pdf/document-parser.registry';
import { LocatorGrounder } from './pdf/locator-grounder';
import { ParseRunRepository, type StoredParseRunDetail } from './persistence/parse-run.repository';
import type {
  DocumentCompareRequest,
  DocumentCompareResult,
  DocumentCompareRunSummary,
  DocumentExtractionRequest,
  DocumentExtractionResult,
  DocumentLocateRequest,
  DocumentLocateResult,
  ExtractedFieldResult,
  ParsedDocument,
} from './types/document-grounding.types';

function computeAverageConfidence(fields: ExtractedFieldResult[]): number {
  const scores = fields.flatMap((f) => f.citations.map((c) => c.confidence));
  if (scores.length === 0) return 0;
  const total = scores.reduce((sum, score) => sum + score, 0);
  return Number((total / scores.length).toFixed(4));
}

/**
 * 智能体模块对外统一服务入口（供 REST Controller 与 MCP Server 共同调用）。
 * 支持多格式文档解析提取、按次绑定持久化查询、免重解析二次定位，以及多 OCR 引擎并排对比评测。
 */
@Injectable()
export class AgentService {
  constructor(
    private readonly graph: PdfAgentGraph,
    private readonly parserRegistry: DocumentParserRegistry,
    private readonly locatorGrounder: LocatorGrounder,
    private readonly parseRunRepo: ParseRunRepository,
    private readonly appConfig: AppConfigService,
    @Optional() @Inject(MINIO) private readonly minio: MinioClient | null = null,
  ) {}

  async extractDocument(request: DocumentExtractionRequest): Promise<DocumentExtractionResult> {
    const fileBuffer = await this.resolveFileBuffer(request.fileBase64, request.minioObjectKey);
    const { parsedDocument: _parsed, ...result } = await this.graph.run({
      documentId: request.documentId,
      fileFormat: request.fileFormat ?? 'pdf',
      mimeType: request.mimeType,
      fileBuffer,
      minioObjectKey: request.minioObjectKey,
      parserType: request.parserType,
      comparisonGroupId: request.comparisonGroupId,
      fields: request.fields,
      provider: request.provider,
      enableVision: request.enableVision,
      syncToBusiness: request.syncToBusiness,
      recipientId: request.recipientId,
    });
    void _parsed;
    return result;
  }

  /**
   * 多 OCR / 解析引擎并排验证对比：对同一份文档并发执行多个 parser，
   * 各自独立落库并关联同一 comparisonGroupId，返回耗时、块数、表格/图片识别量与平均定位置信度。
   */
  async compareParsers(request: DocumentCompareRequest): Promise<DocumentCompareResult> {
    const fileFormat = request.fileFormat ?? 'pdf';
    const fileBuffer = await this.resolveFileBuffer(request.fileBase64, request.minioObjectKey);
    const comparisonGroupId = randomUUID();

    const runs: DocumentCompareRunSummary[] = await Promise.all(
      request.parsers.map(async (parserType): Promise<DocumentCompareRunSummary> => {
        const startedAt = Date.now();
        try {
          const outcome = await this.graph.run({
            documentId: request.documentId,
            fileFormat,
            mimeType: request.mimeType,
            fileBuffer,
            minioObjectKey: request.minioObjectKey,
            parserType,
            comparisonGroupId,
            fields: request.fields,
            provider: request.provider,
            enableVision: request.enableVision,
            syncToBusiness: false,
          });
          const blocks = outcome.parsedDocument.blocks;
          return {
            parseRunId: outcome.parseRunId,
            parser: outcome.parser,
            status: 'completed',
            durationMs: outcome.durationMs,
            unitCount: outcome.unitCount,
            blockCount: blocks.length,
            tableBlockCount: blocks.filter((b) => b.type === 'table_cell').length,
            imageBlockCount: blocks.filter((b) => b.type === 'image').length,
            averageConfidence: computeAverageConfidence(outcome.fields),
            fields: outcome.fields,
            summary: outcome.summary,
          };
        } catch (error) {
          return {
            parser: parserType,
            status: 'failed',
            durationMs: Date.now() - startedAt,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );

    return {
      comparisonGroupId,
      documentId: request.documentId,
      fileFormat,
      runs,
    };
  }

  /**
   * 反推原文定位：
   * - 传入 parseRunId 时，直接从数据库读取该次解析绑定的 blocks 索引反推，秒级返回；
   * - 否则按文件内容现场解析并反推。
   */
  async locateInDocument(request: DocumentLocateRequest): Promise<DocumentLocateResult> {
    let parsed: ParsedDocument;

    if (request.parseRunId?.trim()) {
      parsed = await this.parseRunRepo.loadParsedDocument(request.parseRunId.trim());
    } else {
      if (!request.documentId?.trim()) {
        throw new BadRequestException('documentId is required when parseRunId is not provided');
      }
      const fileBuffer = await this.resolveFileBuffer(request.fileBase64, request.minioObjectKey);
      parsed = await this.parserRegistry.parse(
        {
          documentId: request.documentId,
          fileFormat: request.fileFormat ?? 'pdf',
          buffer: fileBuffer,
        },
        request.parserType,
      );
    }

    return {
      parseRunId: request.parseRunId,
      documentId: parsed.documentId,
      fileFormat: parsed.fileFormat,
      unitCount: parsed.unitCount,
      parser: parsed.parser,
      results: request.queries.map((query) => ({
        query,
        citations: this.locatorGrounder.ground({
          document: parsed,
          exactQuote: query,
        }),
      })),
    };
  }

  getParseRun(parseRunId: string): Promise<StoredParseRunDetail> {
    return this.parseRunRepo.getRunDetail(parseRunId);
  }

  private async resolveFileBuffer(fileBase64?: string, minioObjectKey?: string): Promise<Buffer> {
    if (fileBase64?.trim()) {
      const cleaned = fileBase64.includes(',') ? (fileBase64.split(',')[1] ?? '') : fileBase64;
      return Buffer.from(cleaned.trim(), 'base64');
    }

    if (minioObjectKey?.trim()) {
      if (!this.minio) {
        throw new BadRequestException('MinIO is disabled; provide fileBase64 instead');
      }
      const bucket = this.appConfig.current.minio.bucket;
      const stream = await this.minio.getObject(bucket, minioObjectKey.trim());
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }

    throw new BadRequestException('Either fileBase64 or minioObjectKey must be provided');
  }
}
