import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ParseSource } from '@prisma/client';
import { request } from 'undici';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertSafeUrl } from '../resolve/ssrf-guard';
import { CreateSourceDto } from './dto/create-source.dto';
import { UpdateSourceDto } from './dto/update-source.dto';

export interface SourceCheckResult {
  sourceId: string;
  name: string;
  ok: boolean;
  statusCode: number | null;
  responseMs: number;
  checkedAt: string;
  checkedUrl: string;
  message: string;
  quality: SourceQualityCheck;
}

export type SourceQualityLevel = 'unknown' | 'sd' | 'hd' | 'fhd' | 'uhd';
export type SourceQualityConfidence = 'low' | 'medium' | 'high';

export interface SourceQualityCheck {
  level: SourceQualityLevel;
  label: string;
  score: number;
  confidence: SourceQualityConfidence;
  playableHints: string[];
  resolutionHints: string[];
  contentType: string;
  contentLength: number | null;
  sampleBytes: number;
}

@Injectable()
export class SourcesService {
  // 公开列表读多写少，做进程内缓存，写操作时失效
  private enabledCache: { data: ParseSource[]; expires: number } | null = null;
  private static readonly CACHE_TTL_MS = 30_000;
  private static readonly DEFAULT_TEST_URL = 'https://v.qq.com/';
  private static readonly CHECK_SAMPLE_LIMIT = 128 * 1024;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  private invalidateCache() {
    this.enabledCache = null;
  }

  /** 公开：仅返回启用的解析源，按 sortOrder 排序，带缓存 */
  async listEnabled(): Promise<ParseSource[]> {
    const now = Date.now();
    if (this.enabledCache && this.enabledCache.expires > now) {
      return this.enabledCache.data;
    }
    const data = await this.prisma.parseSource.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    this.enabledCache = { data, expires: now + SourcesService.CACHE_TTL_MS };
    return data;
  }

  /** 管理员：返回全部 */
  listAll(): Promise<ParseSource[]> {
    return this.prisma.parseSource.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string): Promise<ParseSource> {
    const source = await this.prisma.parseSource.findUnique({ where: { id } });
    if (!source) {
      throw new NotFoundException('解析源不存在');
    }
    return source;
  }

  async create(dto: CreateSourceDto): Promise<ParseSource> {
    const source = await this.prisma.parseSource.create({ data: dto });
    this.invalidateCache();
    return source;
  }

  async update(id: string, dto: UpdateSourceDto): Promise<ParseSource> {
    await this.findOne(id);
    const source = await this.prisma.parseSource.update({
      where: { id },
      data: dto,
    });
    this.invalidateCache();
    return source;
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);
    await this.prisma.parseSource.delete({ where: { id } });
    this.invalidateCache();
  }

  async checkOne(id: string, testUrl?: string): Promise<SourceCheckResult> {
    const source = await this.findOne(id);
    return this.checkSource(source, testUrl);
  }

  async checkAll(testUrl?: string): Promise<SourceCheckResult[]> {
    const sources = await this.listAll();
    return Promise.all(sources.map((source) => this.checkSource(source, testUrl)));
  }

  private async checkSource(
    source: ParseSource,
    testUrl = SourcesService.DEFAULT_TEST_URL,
  ): Promise<SourceCheckResult> {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();
    const normalizedTestUrl = testUrl.trim();

    if (!/^https?:\/\//i.test(normalizedTestUrl)) {
      throw new BadRequestException('测试地址必须是 http/https 链接');
    }

    const checkedUrl = source.urlPrefix + encodeURIComponent(normalizedTestUrl);
    const base = {
      sourceId: source.id,
      name: source.name,
      checkedAt,
      checkedUrl,
    };

    let target;
    try {
      target = await assertSafeUrl(checkedUrl);
    } catch (err) {
      return {
        ...base,
        ok: false,
        statusCode: null,
        responseMs: Date.now() - startedAt,
        message: (err as Error).message,
        quality: this.emptyQuality(),
      };
    }

    const timeout = Math.min(this.config.resolveProxyTimeout, 8_000);
    try {
      const upstream = await request(target.url.toString(), {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          accept:
            'text/html,application/xhtml+xml,application/json,application/vnd.apple.mpegurl,video/*,*/*;q=0.8',
          referer: normalizedTestUrl,
          origin: new URL(normalizedTestUrl).origin,
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });

      const sample = await this.readBodySample(
        upstream.body,
        SourcesService.CHECK_SAMPLE_LIMIT,
      );
      upstream.body.destroy();
      const responseMs = Date.now() - startedAt;
      const ok = upstream.statusCode >= 200 && upstream.statusCode < 400;
      const quality = this.analyzeQuality({
        ok,
        contentType: this.headerValue(upstream.headers['content-type']) ?? '',
        contentLength: this.numberHeader(upstream.headers['content-length']),
        sample,
      });

      return {
        ...base,
        ok,
        statusCode: upstream.statusCode,
        responseMs,
        message: ok
          ? `解析源可访问，清晰度${quality.label}`
          : `解析源响应异常：HTTP ${upstream.statusCode}`,
        quality,
      };
    } catch (err) {
      return {
        ...base,
        ok: false,
        statusCode: null,
        responseMs: Date.now() - startedAt,
        message: (err as Error).message || '解析源请求失败或超时',
        quality: this.emptyQuality(),
      };
    }
  }

  private async readBodySample(
    body: AsyncIterable<Buffer | Uint8Array>,
    limit: number,
  ): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remaining = limit - total;
      if (buffer.length >= remaining) {
        chunks.push(buffer.subarray(0, remaining));
        total += remaining;
        break;
      }
      chunks.push(buffer);
      total += buffer.length;
      if (total >= limit) break;
    }
    return Buffer.concat(chunks, total);
  }

  private analyzeQuality({
    ok,
    contentType,
    contentLength,
    sample,
  }: {
    ok: boolean;
    contentType: string;
    contentLength: number | null;
    sample: Buffer;
  }): SourceQualityCheck {
    if (!ok) {
      return this.emptyQuality(contentType, contentLength, sample.length);
    }

    const haystack = `${contentType}\n${sample.toString('utf8')}`.toLowerCase();
    const playableHints = this.unique(
      [
        this.hasAny(haystack, ['.m3u8', 'mpegurl', 'application/vnd.apple.mpegurl'])
          ? 'HLS/m3u8'
          : '',
        this.hasAny(haystack, ['.mp4', 'video/mp4']) ? 'MP4' : '',
        this.hasAny(haystack, ['.flv', 'video/x-flv']) ? 'FLV' : '',
        this.hasAny(haystack, ['.mpd', 'dash+xml']) ? 'DASH' : '',
        this.hasAny(haystack, ['hls.js', 'artplayer', 'dplayer', '<video', 'player'])
          ? '播放器特征'
          : '',
        this.hasAny(haystack, ['application/json', '"url"', '"play"', '"data"'])
          ? '接口数据'
          : '',
      ].filter(Boolean),
    );
    const resolutionHints = this.unique(
      [
        this.hasAny(haystack, ['3840x2160', '2160p', '2160', '4k', 'uhd', '蓝光'])
          ? '4K/蓝光'
          : '',
        this.hasAny(haystack, ['1920x1080', '1080p', '1080', 'fullhd', 'fhd'])
          ? '1080P'
          : '',
        this.hasAny(haystack, ['1280x720', '720p', '720', 'hd', '高清', '超清'])
          ? '720P/高清'
          : '',
        this.hasAny(haystack, ['854x480', '640x360', '480p', '360p', '标清'])
          ? '标清'
          : '',
      ].filter(Boolean),
    );

    let level: SourceQualityLevel = 'unknown';
    if (resolutionHints.includes('4K/蓝光')) level = 'uhd';
    else if (resolutionHints.includes('1080P')) level = 'fhd';
    else if (resolutionHints.includes('720P/高清')) level = 'hd';
    else if (resolutionHints.includes('标清')) level = 'sd';

    const confidence: SourceQualityConfidence =
      resolutionHints.length > 0 ? 'high' : playableHints.length > 0 ? 'medium' : 'low';
    const baseScore: Record<SourceQualityLevel, number> = {
      unknown: playableHints.length > 0 ? 48 : 36,
      sd: 55,
      hd: 72,
      fhd: 86,
      uhd: 96,
    };
    const score = Math.max(
      0,
      Math.min(100, baseScore[level] + Math.min(playableHints.length, 3) * 2),
    );

    return {
      level,
      label: this.qualityLabel(level),
      score,
      confidence,
      playableHints,
      resolutionHints,
      contentType,
      contentLength,
      sampleBytes: sample.length,
    };
  }

  private emptyQuality(
    contentType = '',
    contentLength: number | null = null,
    sampleBytes = 0,
  ): SourceQualityCheck {
    return {
      level: 'unknown',
      label: this.qualityLabel('unknown'),
      score: 0,
      confidence: 'low',
      playableHints: [],
      resolutionHints: [],
      contentType,
      contentLength,
      sampleBytes,
    };
  }

  private qualityLabel(level: SourceQualityLevel): string {
    const labels: Record<SourceQualityLevel, string> = {
      unknown: '未识别',
      sd: '标清',
      hd: '高清',
      fhd: '全高清',
      uhd: '4K/超清',
    };
    return labels[level];
  }

  private hasAny(value: string, keywords: string[]): boolean {
    return keywords.some((keyword) => value.includes(keyword));
  }

  private unique(values: string[]): string[] {
    return Array.from(new Set(values));
  }

  private headerValue(value: string | string[] | undefined): string | null {
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  }

  private numberHeader(value: string | string[] | undefined): number | null {
    const raw = this.headerValue(value);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
}
