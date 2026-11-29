import { Injectable } from '@nestjs/common';
import { HumanMessage } from '@langchain/core/messages';
import { AppLogger, type LoggerApi } from '@nova-cbb/logger';
import { LlmRouterService } from '../llm/llm-router.service';
import type { DocumentBlock, ParsedDocument } from '../types/document-grounding.types';

/**
 * GLM 多模态视觉增强器：
 * 对版面/OCR 切出的图片块（已有精确 locator/bbox）调用 GLM 视觉模型生成文字描述并写入 block.visionText，
 * 既让大模型读懂图表/印章/扫描内容，又严格保留原图精确位置信息与原始 OCR 文本。
 */
@Injectable()
export class VisionEnricherService {
  private readonly logger: LoggerApi;

  constructor(
    private readonly llmRouter: LlmRouterService,
    logger: AppLogger,
  ) {
    this.logger = logger.forContext(VisionEnricherService.name);
  }

  async enrichImageBlocks(document: ParsedDocument): Promise<ParsedDocument> {
    const targets = document.blocks.filter(
      (block) =>
        block.type === 'image' &&
        Boolean(block.imageBase64) &&
        !block.visionText?.trim() &&
        block.text.trim().length === 0,
    );
    if (targets.length === 0) return document;

    if (!this.llmRouter.isConfigured('vision')) {
      this.logger.warn('skipping GLM vision enrichment because llm.glm.apiKey is not configured', {
        documentId: document.documentId,
        imageBlockCount: targets.length,
      });
      return document;
    }

    const visionModel = this.llmRouter.getChatModel('vision');
    const results = await Promise.all(
      targets.map(async (block) => ({
        blockId: block.blockId,
        description: await this.describeSingleBlock(visionModel, block),
      })),
    );
    const enrichedById = new Map<string, string>();
    for (const item of results) {
      if (item.description) {
        enrichedById.set(item.blockId, item.description);
      }
    }

    return {
      ...document,
      blocks: document.blocks.map((block) => {
        const enriched = enrichedById.get(block.blockId);
        return enriched ? { ...block, visionText: enriched } : block;
      }),
    };
  }

  private async describeSingleBlock(
    model: ReturnType<LlmRouterService['getChatModel']>,
    block: DocumentBlock,
  ): Promise<string | null> {
    if (!block.imageBase64) return null;
    const imageUrl = block.imageBase64.startsWith('data:')
      ? block.imageBase64
      : `data:image/png;base64,${block.imageBase64}`;

    const response = await model.invoke([
      new HumanMessage({
        content: [
          {
            type: 'text',
            text: '请准确识别这张文档局部图片中的所有文字、表格数据、印章或图表关键信息，直接输出结构化纯文本，不要编造。',
          },
          {
            type: 'image_url',
            image_url: { url: imageUrl },
          },
        ],
      }),
    ]);

    return typeof response.content === 'string' ? response.content.trim() : null;
  }
}
