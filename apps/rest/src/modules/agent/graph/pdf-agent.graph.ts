import { Injectable } from '@nestjs/common';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { AppLogger, type LoggerApi } from '@nova-cbb/logger';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BusinessService } from '../../business/business.service';
import { LlmRouterService } from '../llm/llm-router.service';
import { DocumentParserRegistry } from '../pdf/document-parser.registry';
import { getEffectiveBlockText, LocatorGrounder } from '../pdf/locator-grounder';
import { VisionEnricherService } from '../pdf/vision-enricher.service';
import { ParseRunRepository } from '../persistence/parse-run.repository';
import type {
  DocumentBlock,
  DocumentExtractionResult,
  DocumentFormat,
  DocumentParserType,
  ExtractedFieldResult,
  ExtractionFieldSpec,
  LlmProviderName,
  ParsedDocument,
} from '../types/document-grounding.types';

const MAX_CHUNK_CHARS = 80_000;
const CHUNK_CONCURRENCY = 2;

const RawFieldExtractionSchema = z.object({
  summary: z.string().describe('对当前片段或文档核心内容的简短摘要'),
  fields: z.array(
    z.object({
      key: z.string().describe('对应请求中的字段 key'),
      value: z.string().nullable().describe('提取出的字段值，文档未提及则为 null'),
      sourceBlockIds: z
        .array(z.string())
        .describe('支撑该字段值的原文块 blockId 列表（如 ["p1_b3"]）'),
      exactQuote: z
        .string()
        .nullable()
        .describe('从文档中逐字摘录的最短原文证据片段，用于精确定位原文位置'),
    }),
  ),
});

type RawFieldExtraction = z.infer<typeof RawFieldExtractionSchema>;

const DocumentAgentState = Annotation.Root({
  parseRunId: Annotation<string>(),
  documentId: Annotation<string>(),
  fileFormat: Annotation<DocumentFormat>(),
  mimeType: Annotation<string | undefined>(),
  fileBuffer: Annotation<Buffer>(),
  parserType: Annotation<DocumentParserType>(),
  fieldSpecs: Annotation<ExtractionFieldSpec[]>(),
  provider: Annotation<LlmProviderName>(),
  enableVision: Annotation<boolean>(),
  syncToBusiness: Annotation<boolean>(),
  recipientId: Annotation<string | undefined>(),
  parsedDocument: Annotation<ParsedDocument | undefined>(),
  rawExtraction: Annotation<RawFieldExtraction | undefined>(),
  groundedFields: Annotation<ExtractedFieldResult[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  businessSynced: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
});

export interface RunDocumentAgentGraphInput {
  documentId: string;
  fileFormat: DocumentFormat;
  mimeType?: string;
  fileBuffer: Buffer;
  minioObjectKey?: string;
  parserType?: DocumentParserType;
  comparisonGroupId?: string;
  fields: ExtractionFieldSpec[];
  provider?: LlmProviderName;
  enableVision?: boolean;
  syncToBusiness?: boolean;
  recipientId?: string;
}

function splitBlocksIntoChunks(blocks: DocumentBlock[], maxChars: number): DocumentBlock[][] {
  const chunks: DocumentBlock[][] = [];
  let current: DocumentBlock[] = [];
  let currentChars = 0;

  for (const block of blocks) {
    const line = `[${block.blockId} | unit=${block.unitIndex} | type=${block.type}] ${getEffectiveBlockText(block)}\n`;
    if (current.length > 0 && currentChars + line.length > maxChars) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(block);
    currentChars += line.length;
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * 基于 LangGraph 的多格式文档解析、分片并发提取、多态定位反推与按次持久化状态图：
 * createRun -> parseDocument -> enrichVision -> extractFields(Map-Reduce) -> groundCitations -> persistRun -> syncBusiness
 */
@Injectable()
export class PdfAgentGraph {
  private readonly logger: LoggerApi;
  private readonly compiledGraph;

  constructor(
    private readonly parserRegistry: DocumentParserRegistry,
    private readonly visionEnricher: VisionEnricherService,
    private readonly llmRouter: LlmRouterService,
    private readonly locatorGrounder: LocatorGrounder,
    private readonly parseRunRepo: ParseRunRepository,
    private readonly business: BusinessService,
    logger: AppLogger,
  ) {
    this.logger = logger.forContext(PdfAgentGraph.name);
    this.compiledGraph = this.buildGraph();
  }

  async run(
    input: RunDocumentAgentGraphInput,
  ): Promise<DocumentExtractionResult & { parsedDocument: ParsedDocument }> {
    const startedAt = Date.now();
    const resolvedModel = this.llmRouter.resolveConfig('extraction', input.provider);
    const resolvedParser = this.parserRegistry.resolveParserType(
      input.fileFormat,
      input.parserType,
    );
    const fileSha256 = createHash('sha256').update(input.fileBuffer).digest('hex');

    const parseRunId = await this.parseRunRepo.createRun({
      documentId: input.documentId,
      comparisonGroupId: input.comparisonGroupId,
      fileFormat: input.fileFormat,
      mimeType: input.mimeType,
      fileSha256,
      minioObjectKey: input.minioObjectKey,
      parserType: resolvedParser,
      llmProvider: resolvedModel.provider,
      llmModel: resolvedModel.modelName,
    });

    try {
      const finalState = await this.compiledGraph.invoke({
        parseRunId,
        documentId: input.documentId,
        fileFormat: input.fileFormat,
        mimeType: input.mimeType,
        fileBuffer: input.fileBuffer,
        parserType: resolvedParser,
        fieldSpecs: input.fields,
        provider: resolvedModel.provider,
        enableVision: input.enableVision ?? true,
        syncToBusiness: input.syncToBusiness ?? false,
        recipientId: input.recipientId,
      });

      if (!finalState.parsedDocument) {
        throw new Error(`Document parsing failed for document ${input.documentId}`);
      }

      const durationMs = Date.now() - startedAt;
      await this.parseRunRepo.completeRun({
        parseRunId,
        parsedDocument: finalState.parsedDocument,
        fields: finalState.groundedFields,
        summary: finalState.rawExtraction?.summary,
        durationMs,
      });

      return {
        parseRunId,
        comparisonGroupId: input.comparisonGroupId,
        documentId: input.documentId,
        fileFormat: input.fileFormat,
        unitCount: finalState.parsedDocument.unitCount,
        parser: finalState.parsedDocument.parser,
        provider: resolvedModel.provider,
        durationMs,
        fields: finalState.groundedFields,
        summary: finalState.rawExtraction?.summary,
        businessSynced: finalState.businessSynced,
        parsedDocument: finalState.parsedDocument,
      };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const message = error instanceof Error ? error.message : String(error);
      await this.parseRunRepo.failRun(parseRunId, message, durationMs);
      throw error;
    }
  }

  private buildGraph() {
    return new StateGraph(DocumentAgentState)
      .addNode('parseDocument', async (state) => {
        const parsedDocument = await this.parserRegistry.parse(
          {
            documentId: state.documentId,
            fileFormat: state.fileFormat,
            mimeType: state.mimeType,
            buffer: state.fileBuffer,
          },
          state.parserType,
        );
        this.logger.info('document parsed into indexed blocks', {
          parseRunId: state.parseRunId,
          documentId: state.documentId,
          fileFormat: state.fileFormat,
          unitCount: parsedDocument.unitCount,
          blockCount: parsedDocument.blocks.length,
          parser: parsedDocument.parser,
        });
        return { parsedDocument };
      })
      .addNode('enrichVision', async (state) => {
        if (!state.enableVision || !state.parsedDocument) return {};
        const enriched = await this.visionEnricher.enrichImageBlocks(state.parsedDocument);
        return { parsedDocument: enriched };
      })
      .addNode('extractFields', async (state) => {
        if (!state.parsedDocument) return {};
        const model = this.llmRouter
          .getChatModel('extraction', { provider: state.provider })
          .withStructuredOutput(RawFieldExtractionSchema);

        const fieldInstructions = state.fieldSpecs
          .map((f) => `- key="${f.key}" (${f.label}): ${f.description}`)
          .join('\n');

        const chunks = splitBlocksIntoChunks(state.parsedDocument.blocks, MAX_CHUNK_CHARS);
        this.logger.info('running chunked structured extraction', {
          parseRunId: state.parseRunId,
          chunkCount: chunks.length,
          provider: state.provider,
        });

        const chunkResults: RawFieldExtraction[] = [];
        for (let i = 0; i < chunks.length; i += CHUNK_CONCURRENCY) {
          const batch = chunks.slice(i, i + CHUNK_CONCURRENCY);
          // oxlint-disable-next-line no-await-in-loop -- 显式按批并发控制 LLM 调用频次
          const batchOutputs = await Promise.all(
            batch.map(async (chunkBlocks, offset) => {
              const chunkIndex = i + offset + 1;
              const documentContext = chunkBlocks
                .map(
                  (block) =>
                    `[${block.blockId} | unit=${block.unitIndex} | type=${block.type}] ${getEffectiveBlockText(block)}`,
                )
                .join('\n');

              return model.invoke([
                [
                  'system',
                  '你是专业的多格式文档关键信息提取智能体。请严格基于带有 [blockId] 标记的文档块提取指定字段。' +
                    '若当前分片中未出现目标信息，fields 返回空数组 []，切勿编造。' +
                    '每个提取项必须给出准确的 sourceBlockIds 和 exactQuote（逐字摘录原文片段，不要改写），以便后续精确反推原文位置。',
                ],
                [
                  'human',
                  `文档格式：${state.fileFormat}（第 ${chunkIndex}/${chunks.length} 分片）\n需要提取的字段：\n${fieldInstructions}\n\n文档内容（含 blockId）：\n${documentContext}`,
                ],
              ]);
            }),
          );
          chunkResults.push(...batchOutputs);
        }

        const mergedFields: RawFieldExtraction['fields'] = [];
        const seen = new Set<string>();
        for (const chunkResult of chunkResults) {
          for (const field of chunkResult.fields) {
            if (!field.value || !field.value.trim()) continue;
            const dedupeKey = `${field.key}::${field.value.trim()}::${field.sourceBlockIds.join(',')}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);
            mergedFields.push(field);
          }
        }

        const summary = chunkResults
          .map((r) => r.summary.trim())
          .filter(Boolean)
          .slice(0, 3)
          .join(' ');

        return {
          rawExtraction: {
            summary,
            fields: mergedFields,
          },
        };
      })
      .addNode('groundCitations', async (state) => {
        if (!state.parsedDocument || !state.rawExtraction) return { groundedFields: [] };
        const parsedDocument = state.parsedDocument;
        const labelByKey = new Map(state.fieldSpecs.map((f) => [f.key, f.label]));

        const groundedFields: ExtractedFieldResult[] = state.rawExtraction.fields.map((item) => ({
          key: item.key,
          label: labelByKey.get(item.key),
          value: item.value,
          exactQuote: item.exactQuote,
          citations: this.locatorGrounder.ground({
            document: parsedDocument,
            exactQuote: item.exactQuote,
            sourceBlockIds: item.sourceBlockIds,
          }),
        }));

        return { groundedFields };
      })
      .addNode('syncBusiness', async (state) => {
        if (!state.syncToBusiness) return { businessSynced: false };
        const receipt = await this.business.syncExtractionResult({
          documentId: state.documentId,
          summary: state.rawExtraction?.summary,
          fieldCount: state.groundedFields.length,
          recipientId: state.recipientId,
        });
        return { businessSynced: receipt.synced };
      })
      .addEdge(START, 'parseDocument')
      .addEdge('parseDocument', 'enrichVision')
      .addEdge('enrichVision', 'extractFields')
      .addEdge('extractFields', 'groundCitations')
      .addEdge('groundCitations', 'syncBusiness')
      .addEdge('syncBusiness', END)
      .compile();
  }
}
