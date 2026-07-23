import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HistoryService } from './history.service';
import { UpsertHistoryDto } from './dto/create-history.dto';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';

@ApiTags('播放历史')
@ApiBearerAuth()
@Controller('history')
export class HistoryController {
  constructor(private readonly historyService: HistoryService) {}

  @Get()
  @ApiOperation({ summary: '获取我的播放历史' })
  list(
    @CurrentUser() user: AuthUser,
    @Query('limit') limit?: string,
  ) {
    return this.historyService.list(user.userId, limit ? Number(limit) : 50);
  }

  @Post()
  @ApiOperation({ summary: '记录/更新观看进度（续播）' })
  upsert(@CurrentUser() user: AuthUser, @Body() dto: UpsertHistoryDto) {
    return this.historyService.upsert(user.userId, dto);
  }

  @Delete('clear')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '清空我的播放历史' })
  async clear(@CurrentUser() user: AuthUser) {
    await this.historyService.clear(user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '删除一条播放历史' })
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.historyService.remove(user.userId, id);
  }
}
