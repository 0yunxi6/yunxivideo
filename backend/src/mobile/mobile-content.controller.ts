import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { MobileContentService } from './mobile-content.service';
import { MobileUserService } from './mobile-user.service';
import { APP_RELEASE } from './app-release';
import { MobileAuthService } from './mobile-auth.service';
import { Public } from '../auth/decorators/public.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { SkipResponseWrapper } from '../common/decorators/skip-response-wrapper.decorator';
import { AppConfigService } from '../config/app-config.service';

/**
 * 移动端内容发现路由（公开）。用 App 原本期望的真实路径，
 * 这些路径网页端不存在，互不冲突；全部返回裸 JSON。
 */
@ApiTags('移动端·内容')
@Controller()
@SkipResponseWrapper()
export class MobileContentController {
  constructor(
    private readonly content: MobileContentService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Get('settings')
  settings() {
    return this.content.settings();
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('hot-ranks')
  hotRanks() {
    return this.content.hotRanks();
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('hot-broadcasts')
  hotBroadcasts() {
    return this.content.hotBroadcasts();
  }

  @Public()
  @Get('video-meta')
  videoMeta(@Query('url') url = '') {
    return this.content.videoMeta(url);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('find-video')
  findVideo(
    @Query('keyword') keyword = '',
    @Query('platform') platform = '',
  ) {
    return this.content.findVideo(keyword, platform);
  }

  @Public()
  @Get('episodes')
  episodes(@Query('platform') platform = '', @Query('title') title = '') {
    return this.content.episodes(platform, title);
  }

  @Public()
  @Get('find-video-url')
  findVideoUrl(
    @Query('platform') platform = '',
    @Query('title') title = '',
    @Query('episode') episode = '',
  ) {
    return this.content.findVideoUrl(platform, title, episode);
  }

  @Public()
  @Get('app-update')
  appUpdate(
    @Query('versionCode') versionCode = '0',
    @Query('version') version = '',
  ) {
    const clientCode = Number(versionCode) || 0;
    const hasUpdate = APP_RELEASE.versionCode > clientCode;
    return {
      ok: true,
      currentVersion: version,
      currentVersionCode: clientCode,
      latestVersion: APP_RELEASE.versionName,
      latestVersionCode: APP_RELEASE.versionCode,
      hasUpdate,
      forceUpdate: false,
      title: hasUpdate ? '发现新版本' : '已是最新版本',
      message: hasUpdate ? '建议更新到最新版以获得更好体验' : '',
      changelog: APP_RELEASE.changelog,
      downloadUrl: APP_RELEASE.downloadPath.startsWith("http")
        ? APP_RELEASE.downloadPath
        : this.config.publicAppUrl + APP_RELEASE.downloadPath,
      fileSize: APP_RELEASE.fileSize,
      publishedAt: APP_RELEASE.publishedAt,
    };
  }

  // 网页「下载 App」用：返回最新版下载信息（公开）
  @Public()
  @Get('app-download')
  appDownload() {
    return {
      versionName: APP_RELEASE.versionName,
      versionCode: APP_RELEASE.versionCode,
      downloadUrl: APP_RELEASE.downloadPath,
      fileName: APP_RELEASE.fileName,
      fileSize: APP_RELEASE.fileSize,
      desktop: {
        versionName: APP_RELEASE.desktop.versionName,
        setupUrl: APP_RELEASE.desktop.setupPath,
        setupFileName: APP_RELEASE.desktop.setupFileName,
        setupFileSize: APP_RELEASE.desktop.setupFileSize,
        portableUrl: APP_RELEASE.desktop.portablePath,
        portableFileName: APP_RELEASE.desktop.portableFileName,
        portableFileSize: APP_RELEASE.desktop.portableFileSize,
      },
      changelog: APP_RELEASE.changelog,
      publishedAt: APP_RELEASE.publishedAt,
    };
  }

  @Public()
  @Post('client-errors')
  @HttpCode(HttpStatus.OK)
  clientErrors() {
    // 客户端错误/反馈收口：记录与否对客户端无影响，直接确认
    return { ok: true };
  }
}

/**
 * 移动端用户数据路由（需登录）。路径 user/* 与网页端 user/* 不冲突
 * （网页端用户接口在 /api/admin、/api/favorites、/api/history，无 user/ 前缀）。
 */
@ApiTags('移动端·用户数据')
@Controller('user')
@SkipResponseWrapper()
export class MobileUserDataController {
  constructor(
    private readonly users: MobileUserService,
    private readonly auth: MobileAuthService,
  ) {}

  @Put('password')
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() body: { oldPassword?: string; newPassword?: string },
  ) {
    await this.auth.changePassword(
      user.userId,
      body.oldPassword ?? '',
      body.newPassword ?? '',
    );
    return { ok: true };
  }

  // ───── 历史 ─────
  @Get('history')
  history(@CurrentUser() user: AuthUser) {
    return this.users.listHistory(user.userId);
  }

  @Post('history/play')
  @HttpCode(HttpStatus.OK)
  async savePlayback(@CurrentUser() user: AuthUser, @Body() body: any) {
    await this.users.savePlayback(user.userId, body);
    return { ok: true };
  }

  @Post('history/progress')
  @HttpCode(HttpStatus.OK)
  async saveProgress(
    @CurrentUser() user: AuthUser,
    @Body() body: { sourceUrl?: string; positionSeconds?: number; durationSeconds?: number },
  ) {
    await this.users.saveProgress(
      user.userId,
      body.sourceUrl ?? '',
      body.positionSeconds ?? 0,
      body.durationSeconds ?? 0,
    );
    return { ok: true };
  }

  @Delete('history')
  @HttpCode(HttpStatus.OK)
  async clearHistory(@CurrentUser() user: AuthUser) {
    await this.users.clearHistory(user.userId);
    return { ok: true };
  }

  @Delete('history/item')
  @HttpCode(HttpStatus.OK)
  async removeHistory(
    @CurrentUser() user: AuthUser,
    @Query('sourceUrl') sourceUrl = '',
  ) {
    await this.users.removeHistory(user.userId, sourceUrl);
    return { ok: true };
  }

  // ───── 收藏 ─────
  @Get('favorites')
  favorites(@CurrentUser() user: AuthUser) {
    return this.users.listFavorites(user.userId);
  }

  @Get('favorites/exists')
  exists(@CurrentUser() user: AuthUser, @Query('sourceUrl') sourceUrl = '') {
    return this.users.isFavorited(user.userId, sourceUrl);
  }

  @Post('favorites')
  @HttpCode(HttpStatus.OK)
  async addFavorite(@CurrentUser() user: AuthUser, @Body() body: any) {
    await this.users.addFavorite(user.userId, body);
    return { ok: true };
  }

  @Delete('favorites')
  @HttpCode(HttpStatus.OK)
  async removeFavorite(
    @CurrentUser() user: AuthUser,
    @Query('sourceUrl') sourceUrl = '',
  ) {
    await this.users.removeFavorite(user.userId, sourceUrl);
    return { ok: true };
  }

  @Delete('favorites/all')
  @HttpCode(HttpStatus.OK)
  async clearFavorites(@CurrentUser() user: AuthUser) {
    await this.users.clearFavorites(user.userId);
    return { ok: true };
  }

  // ───── 行为日志（登录态记录，宽松处理）─────
  @Post('activity')
  @HttpCode(HttpStatus.OK)
  activity() {
    return { ok: true };
  }
}
