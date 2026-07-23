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
import { ProvidersService } from './providers.service';
import { CreateProviderDto } from './dto/create-provider.dto';
import { UpdateProviderDto } from './dto/update-provider.dto';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';

@ApiTags('内容源')
@Controller('providers')
export class ProvidersController {
  constructor(
    private readonly providersService: ProvidersService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: '获取启用的内容源（公开，仅返回 id/name）' })
  async list() {
    const list = await this.providersService.listEnabled();
    // 不向公开端点暴露 apiUrl
    return list.map((p) => ({ id: p.id, name: p.name }));
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Get('all')
  @ApiOperation({ summary: '获取全部内容源（管理员）' })
  listAll() {
    return this.providersService.listAll();
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Post()
  @ApiOperation({ summary: '新增内容源（管理员）' })
  async create(
    @Body() dto: CreateProviderDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const provider = await this.providersService.create(dto);
    await this.audit.record({
      action: AuditAction.CREATE,
      module: '内容源管理',
      targetId: provider.id,
      targetName: provider.name,
      message: `新增内容源 ${provider.name}`,
      detail: { apiUrl: provider.apiUrl, enabled: provider.enabled },
      user,
      request,
    });
    return provider;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Patch(':id')
  @ApiOperation({ summary: '更新内容源（管理员）' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateProviderDto,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const before = await this.providersService.findOne(id);
    const provider = await this.providersService.update(id, dto);
    await this.audit.record({
      action: AuditAction.UPDATE,
      module: '内容源管理',
      targetId: provider.id,
      targetName: provider.name,
      message: `更新内容源 ${provider.name}`,
      detail: {
        before: {
          name: before.name,
          apiUrl: before.apiUrl,
          enabled: before.enabled,
          sortOrder: before.sortOrder,
        },
        after: {
          name: provider.name,
          apiUrl: provider.apiUrl,
          enabled: provider.enabled,
          sortOrder: provider.sortOrder,
        },
      },
      user,
      request,
    });
    return provider;
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '删除内容源（管理员）' })
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
  ) {
    const provider = await this.providersService.findOne(id);
    await this.providersService.remove(id);
    await this.audit.record({
      action: AuditAction.DELETE,
      module: '内容源管理',
      targetId: provider.id,
      targetName: provider.name,
      message: `删除内容源 ${provider.name}`,
      detail: { apiUrl: provider.apiUrl },
      user,
      request,
    });
  }
}
