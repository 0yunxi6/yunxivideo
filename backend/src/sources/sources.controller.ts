import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditAction, AuditStatus, Role } from '@prisma/client';
import type { Request } from 'express';
import { SourcesService } from './sources.service';
import { CheckSourceDto } from './dto/check-source.dto';
import { CreateSourceDto } from './dto/create-source.dto';
import { UpdateSourceDto } from './dto/update-source.dto';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';

const MOBILE_DEFAULT_SOURCE_NAME = '\u9ed8\u8ba4a';

@ApiTags('解析源')
@Controller('sources')
export class SourcesController {
  constructor(
    private readonly sourcesService: SourcesService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: '获取启用的解析源列表（公开）' })
  async list(@Req() request: Request) {
    const sources = await this.sourcesService.listEnabled();
    if (!this.isAndroidClient(request)) return sources;

    // Older APKs request this shared endpoint directly. Keep their server-side
    // playback configuration pinned to default A without changing web/desktop.
    const defaultA = sources.filter(
      (source) => source.name.trim().toLowerCase() === MOBILE_DEFAULT_SOURCE_NAME,
    );
    return defaultA.length > 0 ? defaultA : sources.slice(0, 1);
  }

  private isAndroidClient(request: Request): boolean {
    return /\bandroid\b/i.test(request.get('user-agent') ?? '');
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Get('all')
  @ApiOperation({ summary: '获取全部解析源（管理员）' })
  listAll() {
    return this.sourcesService.listAll();
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Post()
  @ApiOperation({ summary: '新增解析源（管理员）' })
  async create(
    @Body() dto: CreateSourceDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const source = await this.sourcesService.create(dto);
    await this.audit.record({
      action: AuditAction.CREATE,
      module: '解析源管理',
      targetId: source.id,
      targetName: source.name,
      message: `新增解析源 ${source.name}`,
      detail: { urlPrefix: source.urlPrefix, enabled: source.enabled },
      user,
      request,
    });
    return source;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Post('check-all')
  @ApiOperation({ summary: '批量检查解析源可用性（管理员）' })
  async checkAll(
    @Body() dto: CheckSourceDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const results = await this.sourcesService.checkAll(dto.testUrl);
    const okCount = results.filter((item) => item.ok).length;
    await this.audit.record({
      action: AuditAction.CHECK,
      module: '解析源管理',
      targetName: '全部解析源',
      status: okCount === results.length ? AuditStatus.SUCCESS : AuditStatus.FAILED,
      message: `批量检查解析源：${okCount}/${results.length} 可用`,
      detail: {
        testUrl: dto.testUrl,
        results: results.map((item) => ({
          sourceId: item.sourceId,
          name: item.name,
          ok: item.ok,
          responseMs: item.responseMs,
          quality: item.quality.label,
        })),
      },
      user,
      request,
    });
    return results;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Post(':id/check')
  @ApiOperation({ summary: '检查单个解析源可用性（管理员）' })
  async checkOne(
    @Param('id') id: string,
    @Body() dto: CheckSourceDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const result = await this.sourcesService.checkOne(id, dto.testUrl);
    await this.audit.record({
      action: AuditAction.CHECK,
      module: '解析源管理',
      targetId: result.sourceId,
      targetName: result.name,
      status: result.ok ? AuditStatus.SUCCESS : AuditStatus.FAILED,
      message: `检查解析源 ${result.name}：${result.message}`,
      detail: {
        checkedUrl: result.checkedUrl,
        responseMs: result.responseMs,
        statusCode: result.statusCode,
        quality: {
          level: result.quality.level,
          label: result.quality.label,
          score: result.quality.score,
          confidence: result.quality.confidence,
          playableHints: result.quality.playableHints,
          resolutionHints: result.quality.resolutionHints,
        },
      },
      user,
      request,
    });
    return result;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Patch(':id')
  @ApiOperation({ summary: '更新解析源（管理员）' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateSourceDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const before = await this.sourcesService.findOne(id);
    const source = await this.sourcesService.update(id, dto);
    await this.audit.record({
      action: AuditAction.UPDATE,
      module: '解析源管理',
      targetId: source.id,
      targetName: source.name,
      message: `更新解析源 ${source.name}`,
      detail: {
        before: {
          name: before.name,
          urlPrefix: before.urlPrefix,
          enabled: before.enabled,
          sortOrder: before.sortOrder,
        },
        after: {
          name: source.name,
          urlPrefix: source.urlPrefix,
          enabled: source.enabled,
          sortOrder: source.sortOrder,
        },
      },
      user,
      request,
    });
    return source;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '删除解析源（管理员）' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const source = await this.sourcesService.findOne(id);
    await this.sourcesService.remove(id);
    await this.audit.record({
      action: AuditAction.DELETE,
      module: '解析源管理',
      targetId: source.id,
      targetName: source.name,
      message: `删除解析源 ${source.name}`,
      detail: { urlPrefix: source.urlPrefix },
      user,
      request,
    });
  }
}
