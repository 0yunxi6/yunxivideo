import {
  All,
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { ResolveService } from './resolve.service';
import { ResolveDto } from './dto/resolve.dto';
import { ResolveEpisodeDto } from './dto/resolve-episode.dto';
import { Public } from '../auth/decorators/public.decorator';
import { SkipResponseWrapper } from '../common/decorators/skip-response-wrapper.decorator';

@ApiTags('解析')
@Controller('resolve')
export class ResolveController {
  constructor(private readonly resolveService: ResolveService) {}

  @Public()
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Get('episodes')
  @ApiOperation({
    summary: '查询可播放的官方页面选集（腾讯、哔哩哔哩、优酷、芒果、爱奇艺）',
  })
  async officialEpisodes(
    @Query('title') title: string,
    @Query('sourceFrom') sourceFrom?: string,
  ) {
    const cleanTitle = title?.trim();
    if (!cleanTitle || cleanTitle.length > 120) {
      throw new BadRequestException('影片标题不能为空且不能超过 120 个字符');
    }
    const episodes = await this.resolveService.listOfficialEpisodes(cleanTitle, {
      sourceFrom: sourceFrom?.trim().slice(0, 80),
    });
    return {
      title: cleanTitle,
      platform: episodes[0]?.platform ?? null,
      episodes: episodes.map((episode, index) => ({
        index,
        name: episode.episode || `第${episode.episodeNumber ?? index + 1}集`,
        url: episode.url,
        platform: episode.platform,
        cover: episode.cover ?? null,
        episodeNumber: episode.episodeNumber ?? index + 1,
        totalEpisodes: episode.totalEpisodes ?? episodes.length,
      })),
    };
  }

  @Public()
  // 影视库分集播放解析：判断直链或需经解析源
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('episode')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '解析分集播放地址（区分 m3u8 直链 / 原站页面）',
  })
  resolveEpisode(@Body() dto: ResolveEpisodeDto, @Req() request: Request) {
    return this.resolveService.resolveEpisode(dto.url, dto.sourceId, {
      title: dto.title,
      episodeName: dto.episodeName,
      episodeIndex: dto.episodeIndex,
      sourceFrom: dto.sourceFrom,
      preferDefaultA: this.isAndroidClient(request),
    });
  }

  @ApiBearerAuth()
  // 解析端点重点限流，防止被当作开放代理滥用
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '校验链接并返回解析播放 URL（直连模式）' })
  resolve(@Body() dto: ResolveDto) {
    return this.resolveService.buildPlayerUrl(dto.videoUrl, dto.sourceId);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('proxy')
  @SkipResponseWrapper()
  @ApiOperation({
    summary: '代理转发解析播放页（供 iframe src 使用）',
    description:
      '第三方解析页代理兼容性有限，失败时前端应回退到直连模式。',
  })
  async proxy(
    @Query('videoUrl') videoUrl: string,
    @Query('sourceId') sourceId: string,
    @Req() request: Request,
    @Res() res: Response,
  ) {
    await this.resolveService.proxyPlayer(
      videoUrl,
      sourceId,
      res,
      this.isAndroidClient(request),
    );
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('embed')
  @SkipResponseWrapper()
  @ApiOperation({
    summary: '直接代理嵌入采集源自有播放页（供 iframe src 使用）',
    description: '不经解析源，剥掉 X-Frame-Options 后回传。',
  })
  async embed(@Query('url') url: string, @Res() res: Response) {
    await this.resolveService.proxyEmbed(url, res);
  }

  @Public()
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  @All('asset')
  @SkipResponseWrapper()
  @ApiOperation({
    summary: '通用资源代理（供解析源代理页内部请求使用）',
    description:
      '解析页被本站代理后，其对原站的 fetch/XHR 会跨域；经此端点由服务端中转并加 CORS 头，避免 Failed to fetch。',
  })
  async asset(
    @Query('url') url: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.resolveService.proxyAsset(url, req, res);
  }

  @Public()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Get('hls')
  @SkipResponseWrapper()
  @ApiOperation({
    summary: 'HLS 代理（m3u8 + 分片），绕过防盗链与 CORS',
    description: '后端带源站 referer 取流，改写 m3u8 内部地址指向本代理。',
  })
  async hls(@Query('url') url: string, @Res() res: Response) {
    await this.resolveService.proxyHls(url, res);
  }

  @Public()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Get('hlsjs')
  @SkipResponseWrapper()
  @ApiOperation({
    summary: 'HLS 播放内核脚本（供解析源代理页使用）',
  })
  async hlsjs(@Res() res: Response) {
    await this.resolveService.serveHlsJs(res);
  }

  private isAndroidClient(request: Request): boolean {
    return /\bandroid\b/i.test(request.get('user-agent') ?? '');
  }
}
