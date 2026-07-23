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
import { AuditAction, Role } from '@prisma/client';
import type { Request } from 'express';
import { PlatformsService } from './platforms.service';
import { CreatePlatformDto } from './dto/create-platform.dto';
import { UpdatePlatformDto } from './dto/update-platform.dto';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';

@ApiTags('平台')
@Controller('platforms')
export class PlatformsController {
  constructor(
    private readonly platformsService: PlatformsService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: '获取启用的平台列表（公开）' })
  list() {
    return this.platformsService.listEnabled();
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Get('all')
  @ApiOperation({ summary: '获取全部平台（管理员）' })
  listAll() {
    return this.platformsService.listAll();
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Post()
  @ApiOperation({ summary: '新增平台（管理员）' })
  async create(
    @Body() dto: CreatePlatformDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const platform = await this.platformsService.create(dto);
    await this.audit.record({
      action: AuditAction.CREATE,
      module: '平台白名单',
      targetId: platform.id,
      targetName: platform.name,
      message: `新增平台 ${platform.name}`,
      detail: { domain: platform.domain, enabled: platform.enabled },
      user,
      request,
    });
    return platform;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Patch(':id')
  @ApiOperation({ summary: '更新平台（管理员）' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdatePlatformDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const before = await this.platformsService.findOne(id);
    const platform = await this.platformsService.update(id, dto);
    await this.audit.record({
      action: AuditAction.UPDATE,
      module: '平台白名单',
      targetId: platform.id,
      targetName: platform.name,
      message: `更新平台 ${platform.name}`,
      detail: {
        before: {
          name: before.name,
          domain: before.domain,
          enabled: before.enabled,
          sortOrder: before.sortOrder,
        },
        after: {
          name: platform.name,
          domain: platform.domain,
          enabled: platform.enabled,
          sortOrder: platform.sortOrder,
        },
      },
      user,
      request,
    });
    return platform;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '删除平台（管理员）' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const platform = await this.platformsService.findOne(id);
    await this.platformsService.remove(id);
    await this.audit.record({
      action: AuditAction.DELETE,
      module: '平台白名单',
      targetId: platform.id,
      targetName: platform.name,
      message: `删除平台 ${platform.name}`,
      detail: { domain: platform.domain },
      user,
      request,
    });
  }
}
