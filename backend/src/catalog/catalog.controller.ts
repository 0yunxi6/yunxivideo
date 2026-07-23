import {
  Controller,
  Get,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { request } from 'undici';
import { CatalogService } from './catalog.service';
import { Public } from '../auth/decorators/public.decorator';
import { SkipResponseWrapper } from '../common/decorators/skip-response-wrapper.decorator';
import { assertSafeUrl } from '../resolve/ssrf-guard';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function escapeSvgText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[char];
  });
}

function fallbackImage(titleValue?: string): Buffer {
  const title = escapeSvgText(titleValue?.trim().slice(0, 18) || '暂无封面');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450">
  <rect width="300" height="450" fill="#12161b"/>
  <rect x="18" y="18" width="264" height="414" rx="6" fill="#171c22" stroke="#303842"/>
  <rect x="114" y="128" width="72" height="62" rx="4" fill="none" stroke="#ff8f6b" stroke-opacity=".68"/>
  <path d="M138 145 L138 173 L164 159 Z" fill="#ff8f6b"/>
  <text x="150" y="236" text-anchor="middle" fill="#f4f7fb" font-size="22" font-weight="800" font-family="Arial, 'Microsoft YaHei', sans-serif">${title}</text>
  <line x1="90" y1="278" x2="210" y2="278" stroke="#343c46"/>
  <text x="150" y="308" text-anchor="middle" fill="#8994a0" font-size="15" font-weight="700" font-family="Arial, 'Microsoft YaHei', sans-serif">暂无封面</text>
</svg>`;
  return Buffer.from(svg);
}

@ApiTags('影视库')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Public()
  @Get('categories')
  @ApiOperation({ summary: '获取分类导航' })
  categories(@Query('providerId') providerId?: string) {
    return this.catalogService.getCategories(providerId);
  }

  @Public()
  @SkipResponseWrapper()
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @Get('image')
  @ApiOperation({ summary: '安全代理影视封面和背景图' })
  async image(
    @Query('url') rawUrl: string,
    @Query('title') title: string | undefined,
    @Res() res: Response,
  ) {
    try {
      const { url } = await assertSafeUrl(rawUrl);
      const upstream = await request(url, {
        method: 'GET',
        headers: {
          accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          referer: `${url.protocol}//${url.host}/`,
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
        },
        headersTimeout: 8_000,
        bodyTimeout: 12_000,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        await upstream.body.dump();
        throw new Error(`上游图片响应 ${upstream.statusCode}`);
      }
      const contentType = String(upstream.headers['content-type'] ?? '').split(';')[0];
      const contentLength = Number(upstream.headers['content-length'] ?? 0);
      if (!contentType.startsWith('image/')) {
        await upstream.body.dump();
        throw new Error('上游内容不是图片');
      }
      if (contentLength > MAX_IMAGE_BYTES) {
        await upstream.body.dump();
        throw new Error('图片超过 8MB 限制');
      }
      const bytes = Buffer.from(await upstream.body.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES) {
        throw new Error('图片超过 8MB 限制');
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      res.setHeader('Content-Length', String(bytes.length));
      res.send(bytes);
    } catch {
      const bytes = fallbackImage(title);
      res.status(200);
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('Content-Length', String(bytes.length));
      res.setHeader('X-Yunqi-Image-Fallback', '1');
      res.send(bytes);
    }
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('home')
  @ApiOperation({ summary: '首页聚合（轮播 + 多分类区块）' })
  home(@Query('providerId') providerId?: string) {
    return this.catalogService.getHome(providerId);
  }

  @Public()
  // 列表/搜索访问频繁，限流稍宽
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('channel/:channel')
  @ApiOperation({ summary: 'Top navigation content channel' })
  channel(
    @Param('channel') channel: string,
    @Query('providerId') providerId?: string,
  ) {
    return this.catalogService.getChannel(channel, providerId);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('list')
  @ApiOperation({ summary: '影片列表（分类/搜索/分页）' })
  list(
    @Query('providerId') providerId?: string,
    @Query('typeId') typeId?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
  ) {
    return this.catalogService.getList({
      providerId,
      typeId,
      keyword,
      page: page ? Number(page) : 1,
    });
  }

  @Public()
  @Get('detail/:vodId')
  @ApiOperation({ summary: '影片详情与分集' })
  detail(
    @Param('vodId') vodId: string,
    @Query('providerId') providerId?: string,
  ) {
    return this.catalogService.getDetail(vodId, providerId);
  }
}
