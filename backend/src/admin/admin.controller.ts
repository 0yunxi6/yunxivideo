import { Body, Controller, Get, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { AdminService } from './admin.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { AuditService } from '../audit/audit.service';
import { AuditLogQueryDto } from '../audit/dto/audit-log-query.dto';

@ApiTags('后台管理')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly auditService: AuditService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: '后台总览数据' })
  overview() {
    return this.adminService.overview();
  }

  @Get('users')
  @ApiOperation({ summary: '用户管理列表' })
  users(
    @Query('q') q = '',
    @Query('role') role = '',
    @Query('status') status = '',
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '12',
  ) {
    return this.adminService.users({
      q,
      role,
      status,
      page: Number(page),
      pageSize: Number(pageSize),
    });
  }

  @Patch('users/:id')
  @ApiOperation({ summary: '更新用户状态、角色或昵称' })
  updateUser(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() currentUser: AuthUser,
    @Req() request: Request,
  ) {
    return this.adminService.updateUser(id, dto, currentUser, request);
  }

  @Get('activity')
  @ApiOperation({ summary: '最近播放与收藏动态' })
  activity(
    @Query('q') q = '',
    @Query('user') user = '',
    @Query('channel') channel = 'all',
    @Query('range') range = 'all',
    @Query('historyPage') historyPage = '1',
    @Query('favoritePage') favoritePage = '1',
    @Query('pageSize') pageSize = '12',
  ) {
    return this.adminService.activity({
      q,
      user,
      channel,
      range,
      historyPage: Number(historyPage),
      favoritePage: Number(favoritePage),
      pageSize: Number(pageSize),
    });
  }

  @Get('audit-logs')
  @ApiOperation({ summary: '后台操作日志' })
  auditLogs(@Query() query: AuditLogQueryDto) {
    return this.auditService.list({
      q: query.q,
      module: query.module,
      action: query.action,
      status: query.status,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 12),
    });
  }
}
