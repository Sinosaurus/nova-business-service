import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AgentService } from './agent.service';
import { CompareParsersDto, ExtractDocumentDto, LocateDocumentDto } from './dto/extract-pdf.dto';
import type { StoredParseRunDetail } from './persistence/parse-run.repository';
import type {
  DocumentCompareResult,
  DocumentExtractionResult,
  DocumentLocateResult,
} from './types/document-grounding.types';

@ApiTags('agent')
@ApiBearerAuth()
@Controller('agent/documents')
export class AgentController {
  constructor(private readonly agentService: AgentService) {}

  @Post('extract')
  @ApiOperation({
    summary: '解析多格式文档、提取关键内容、反推原文定位（bbox/单元格/段落/行偏移）并按次持久化',
  })
  extract(@Body() body: ExtractDocumentDto): Promise<DocumentExtractionResult> {
    return this.agentService.extractDocument(body);
  }

  @Post('compare')
  @ApiOperation({
    summary: '多 OCR / 解析引擎并排验证对比（同一文档并发执行多个引擎并各自持久化留痕）',
  })
  compare(@Body() body: CompareParsersDto): Promise<DocumentCompareResult> {
    return this.agentService.compareParsers(body);
  }

  @Post('locate')
  @ApiOperation({
    summary: '反推原文定位（支持传 parseRunId 直接查库秒级定位，或上传文件现场解析）',
  })
  locate(@Body() body: LocateDocumentDto): Promise<DocumentLocateResult> {
    return this.agentService.locateInDocument(body);
  }

  @Get('runs/:parseRunId')
  @ApiOperation({ summary: '按 parseRunId 查询该次解析绑定的提取结果与元信息' })
  getParseRun(
    @Param('parseRunId', ParseUUIDPipe) parseRunId: string,
  ): Promise<StoredParseRunDetail> {
    return this.agentService.getParseRun(parseRunId);
  }
}
