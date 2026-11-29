import { Injectable } from '@nestjs/common';
import type {
  DocumentBlock,
  DocumentUnitInfo,
  NormalizedBBox,
  ParsedDocument,
} from '../types/document-grounding.types';
import type { DocumentParseInput, DocumentParserProvider } from './document-parser.interface';
import { clamp01, mergeBBoxes } from './locator-grounder';

interface PdfJsTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

interface PdfJsPage {
  getViewport(params: { scale: number }): { width: number; height: number };
  getTextContent(): Promise<{ items: PdfJsTextItem[] }>;
}

interface PdfJsDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
  destroy?: () => Promise<void>;
}

interface PdfJsModule {
  getDocument(params: { data: Uint8Array; useSystemFonts?: boolean }): {
    promise: Promise<PdfJsDocument>;
    destroy?: () => Promise<void>;
  };
}

const loadPdfJs = new Function('specifier', 'return import(specifier);') as (
  specifier: string,
) => Promise<PdfJsModule>;

interface RawTextSegment {
  text: string;
  bbox: NormalizedBBox;
  centerY: number;
}

/**
 * 本地电子版 PDF 解析器（基于 pdfjs-dist），输出归一化 bbox 定位器。
 */
@Injectable()
export class PdfJsParser implements DocumentParserProvider {
  readonly parserType = 'pdfjs' as const;
  readonly supportedFormats = ['pdf'] as const;

  async parse(input: DocumentParseInput): Promise<ParsedDocument> {
    const pdfjs = await loadPdfJs('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(input.buffer),
      useSystemFonts: true,
    });
    const doc = await loadingTask.promise;

    const units: DocumentUnitInfo[] = [];
    const blocks: DocumentBlock[] = [];

    try {
      const pageNumbers = Array.from({ length: doc.numPages }, (_, index) => index + 1);
      const parsedPages = await Promise.all(
        pageNumbers.map(async (pageNumber) => {
          const page = await doc.getPage(pageNumber);
          const viewport = page.getViewport({ scale: 1 });
          const pageWidth = viewport.width || 1;
          const pageHeight = viewport.height || 1;
          const content = await page.getTextContent();
          const segments: RawTextSegment[] = [];

          for (const item of content.items) {
            const text = item.str?.trim();
            if (!text || !item.transform || item.transform.length < 6) continue;

            const tx = item.transform[4] ?? 0;
            const ty = item.transform[5] ?? 0;
            const fontHeight =
              item.height && item.height > 0
                ? item.height
                : Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) || 12;
            const itemWidth =
              item.width && item.width > 0 ? item.width : fontHeight * text.length * 0.5;

            const x0 = clamp01(tx / pageWidth);
            const x1 = clamp01((tx + itemWidth) / pageWidth);
            const y0 = clamp01(1 - (ty + fontHeight) / pageHeight);
            const y1 = clamp01(1 - ty / pageHeight);

            segments.push({
              text,
              bbox: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
              centerY: (y0 + y1) / 2,
            });
          }

          return {
            unitInfo: { index: pageNumber, width: pageWidth, height: pageHeight },
            lineBlocks: this.groupSegmentsIntoLines(pageNumber, segments),
          };
        }),
      );

      for (const parsedPage of parsedPages) {
        units.push(parsedPage.unitInfo);
        blocks.push(...parsedPage.lineBlocks);
      }
    } finally {
      if (typeof doc.destroy === 'function') {
        await doc.destroy();
      } else if (typeof loadingTask.destroy === 'function') {
        await loadingTask.destroy();
      }
    }

    return {
      documentId: input.documentId,
      fileFormat: input.fileFormat,
      mimeType: input.mimeType,
      unitCount: doc.numPages,
      units,
      blocks,
      parser: this.parserType,
      parserVersion: 'pdfjs-dist',
    };
  }

  private groupSegmentsIntoLines(page: number, segments: RawTextSegment[]): DocumentBlock[] {
    if (segments.length === 0) return [];

    const sorted = segments.toSorted((a, b) => {
      if (Math.abs(a.centerY - b.centerY) > 0.008) return a.centerY - b.centerY;
      return a.bbox[0] - b.bbox[0];
    });

    const lines: RawTextSegment[][] = [];
    for (const seg of sorted) {
      const currentLine = lines[lines.length - 1];
      const anchor = currentLine?.[0];
      if (currentLine && anchor && Math.abs(seg.centerY - anchor.centerY) <= 0.01) {
        currentLine.push(seg);
      } else {
        lines.push([seg]);
      }
    }

    return lines.map((line, index) => {
      const ordered = line.toSorted((a, b) => a.bbox[0] - b.bbox[0]);
      return {
        blockId: `p${page}_b${index + 1}`,
        unitIndex: page,
        type: 'text',
        text: ordered.map((s) => s.text).join(' '),
        locator: {
          kind: 'bbox',
          page,
          bbox: mergeBBoxes(ordered.map((s) => s.bbox)),
        },
      };
    });
  }
}
