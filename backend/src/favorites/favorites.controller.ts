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
import { FavoritesService } from './favorites.service';
import { CreateFavoriteDto } from './dto/create-favorite.dto';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';

@ApiTags('收藏')
@ApiBearerAuth()
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  @Get()
  @ApiOperation({ summary: '获取我的收藏' })
  list(@CurrentUser() user: AuthUser) {
    return this.favoritesService.list(user.userId);
  }

  @Post()
  @ApiOperation({ summary: '添加收藏' })
  add(@CurrentUser() user: AuthUser, @Body() dto: CreateFavoriteDto) {
    return this.favoritesService.add(user.userId, dto);
  }

  @Delete('vod')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '按影片取消收藏（providerId + vodId）' })
  async removeByVod(
    @CurrentUser() user: AuthUser,
    @Query('providerId') providerId: string,
    @Query('vodId') vodId: string,
  ) {
    await this.favoritesService.removeByVod(user.userId, providerId, vodId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '取消收藏' })
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.favoritesService.remove(user.userId, id);
  }
}
