import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { request } from 'undici';
import { Request as ExpressRequest, Response } from 'express';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SourcesService } from '../sources/sources.service';
import { PlatformsService } from '../platforms/platforms.service';
import { AppConfigService } from '../config/app-config.service';
import { assertSafeUrl, type ValidatedUrl } from './ssrf-guard';

type ResolveEpisodeContext = {
  title?: string;
  episodeName?: string;
  episodeIndex?: number;
  sourceFrom?: string;
  preferDefaultA?: boolean;
};

type OfficialPlatform = 'tencent' | 'bilibili' | 'youku' | 'mgtv' | 'iqiyi';

export type OfficialEpisodeResolveResult = {
  platform: OfficialPlatform;
  url: string;
  title: string;
  episode: string;
  source: string;
  score: number;
  cover?: string;
  episodeNumber?: number;
  totalEpisodes?: number;
};

type TencentSeriesConfig = {
  title: string;
  cid: string;
  coverUrl: string;
};

type TencentVideoIdsCacheEntry = {
  expiresAt: number;
  ids: string[];
};

type OfficialEpisodeListCacheEntry = {
  expiresAt: number;
  episodes: OfficialEpisodeResolveResult[];
};

type TencentSeriesSearchResult = {
  cid: string;
  title: string;
  cover: string;
  score: number;
};

type BilibiliMediaSearchResult = {
  seasonId: number;
  title: string;
  cover: string;
  episodeSize: number;
};

type YoukuSeriesSearchResult = {
  showId: string;
  title: string;
  cover: string;
  firstEpisodeUrl: string;
  totalEpisodes: number;
  score: number;
  searchEpisodes: OfficialEpisodeResolveResult[];
};

const TENCENT_SERIES: TencentSeriesConfig[] = [
  {
    title: '\u4ed9\u9006',
    cid: 'mzc00200aaogpgh',
    coverUrl: 'https://v.qq.com/x/cover/mzc00200aaogpgh.html',
  },
];

const TENCENT_VIDEO_IDS_CACHE_TTL_MS = 60 * 60_000;
const OFFICIAL_EPISODE_LIST_CACHE_TTL_MS = 60 * 60_000;
const OFFICIAL_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MOBILE_DEFAULT_SOURCE_NAME = '\u9ed8\u8ba4a';
const FONGMI_ROUTE_COOKIE = 'yunqi_fongmi_route';
const HLS_MAX_REDIRECTS = 3;
const HLS_PROXY_CACHE_VERSION = '20260715r2';
const HLS_REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const TENCENT_SEARCH_API =
  'https://pbaccess.video.qq.com/trpc.videosearch.mobile_search.MultiTerminalSearch/MbSearch?vplatform=2';
const YOUKU_SEARCH_API = 'https://search.youku.com/api/search';
const KAN360_SEARCH_API = 'https://api.so.360kan.com/index';
const IQIYI_SEARCH_API = 'https://search.video.iqiyi.com/o';
const IQIYI_EPISODE_API =
  'https://pcw-api.iqiyi.com/albums/album/avlistinfo';
const YOUKU_VID_PATTERN = /^[A-Za-z0-9_-]{6,80}={0,2}$/;
const BILI_NOISE_PATTERN =
  /(?:\u6f2b\u526a|\u526a\u8f91|\u89e3\u8bf4|reaction|\u4e8c\u521b|\u6df7\u526a|\u5408\u96c6|\u76d8\u70b9|\u9884\u544a|MAD|AMV)/i;
const EPISODE_RANGE_PATTERN =
  /\d{1,4}\s*(?:-|\u2013|\u2014|~|\uff5e|\u5230|\u81f3)\s*\d{1,4}\s*[\u96c6\u8bdd\u671f\u56de]/;
const TENCENT_SHORT_VIDEO_TITLE_PATTERN =
  /(?:\u539f\u8457\u89e3\u6790|\u7eaf\u4eab|\u54c1\u9274|\u70ed\u8bdd|\u62a2\u5148\u770b|\u9009\u96c6\u770b|\u8bb2\u89e3|\u63a2\u73ed|\u526a\u8f91|\u89e3\u8bf4)|^\u300a.+\u300b/i;
const OFFICIAL_SIDE_SERIES_PATTERN =
  /(?:\u901f\u89c8\u7248|\u5408\u96c6\u7bc7|\u5267\u573a\u7248|\u756a\u5916|\u82b1\u7d6e|\u9884\u544a|\u7279\u522b\u7bc7)/;
const SEASON_CN_PATTERN =
  /\u7b2c\s*([\u96f6\u3007\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343]+)\s*\u5b63/g;
const SEASON_DIGIT_PATTERN = /\u7b2c\s*(\d{1,4})\s*\u5b63/;
const PART_CN_PATTERN =
  /\u7b2c\s*([\u96f6\u3007\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343]+)\s*(?:\u90e8|\u7bc7)/g;
const TRAILING_SEASON_DIGIT_PATTERN = /^(.{2,}?)([1-9]\d?)$/;

@Injectable()
export class ResolveService {
  private readonly logger = new Logger(ResolveService.name);
  private readonly tencentVideoIdsCache = new Map<
    string,
    TencentVideoIdsCacheEntry
  >();
  private readonly officialEpisodeListCache = new Map<
    string,
    OfficialEpisodeListCacheEntry
  >();

  constructor(
    private readonly sources: SourcesService,
    private readonly platforms: PlatformsService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * 校验视频链接与解析源，返回拼接好的解析播放 URL。
   * 前端可选择直接用此 URL 内嵌 iframe（直连），或走 /resolve/proxy（代理）。
   */
  async buildPlayerUrl(
    videoUrl: string,
    sourceId: string,
  ): Promise<{ playerUrl: string; videoHost: string; platformName: string | null }> {
    const allowedDomains = await this.platforms.getEnabledDomains();

    let validated;
    try {
      validated = await assertSafeUrl(videoUrl, { allowedDomains });
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    const source = await this.sources.findOne(sourceId).catch(() => null);
    if (!source || !source.enabled) {
      throw new NotFoundException('解析源不存在或已停用');
    }

    const platformName = await this.matchPlatformName(validated.host);
    const playerUrl = source.urlPrefix + encodeURIComponent(videoUrl.trim());

    return { playerUrl, videoHost: validated.host, platformName };
  }

  private async matchPlatformName(host: string): Promise<string | null> {
    const platforms = await this.platforms.listEnabled();
    const matched = platforms.find(
      (p) =>
        host === p.domain.toLowerCase() ||
        host.endsWith(`.${p.domain.toLowerCase()}`),
    );
    return matched?.name ?? null;
  }

  /**
   * 解析一条分集播放地址，返回播放方式。
   *
   * 按产品要求，分集播放必须先进入官方页面 + 解析线路。
   * 即使原地址本身是 m3u8/mp4，也返回解析源播放地址；解析页内部再把解析后的
   * 媒体地址接入本后端 HLS 代理，避免 CORS/防盗链导致无法播放。
   */
  async resolveEpisode(
    rawUrl: string,
    sourceId?: string,
    context: ResolveEpisodeContext = {},
  ): Promise<{
    type: 'parse';
    playUrl: string;
    format: 'other';
    proxyUrl: string; // parse 模式经后端代理的 iframe 地址
    parsePlayUrl: string; // 解析源直连地址（备选）
    parseProxyUrl: string; // 解析源经后端代理地址（备选 iframe）
    videoHost: string;
    parseTargetUrl: string;
    parseTargetHost: string;
    parseTargetPlatform: OfficialPlatform;
    sourceId: string;
  }> {
    const url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new BadRequestException('无效的播放地址');
    }

    let host = '';
    try {
      host = new URL(url).host.toLowerCase();
    } catch {
      throw new BadRequestException('无效的播放地址');
    }

    // 选解析源：默认取后台启用列表的第一条，后台 sortOrder 决定首选线路。
    const source = await this.selectParseSource(
      sourceId,
      context.preferDefaultA ?? false,
    );
    if (!source) {
      throw new BadRequestException('尚无可用解析源，无法播放');
    }

    if (!this.cleanText(context.title) && !this.isOfficialPlatformUrl(url)) {
      throw new BadRequestException('缺少影片标题，无法匹配官方播放页面');
    }

    const officialMatch = await this.resolvePreferredParseTargetUrl(
      url,
      context,
    );
    if (!officialMatch) {
      throw new NotFoundException(
        `未匹配到官方播放页面：${this.cleanText(context.title)} ${
          context.episodeName ||
          (context.episodeIndex !== undefined ? `第${context.episodeIndex + 1}集` : '')
        }`.trim(),
      );
    }
    const parseTargetUrl = officialMatch.url;
    const parseTargetHost = new URL(parseTargetUrl).host.toLowerCase();
    const parseTargetPlatform = officialMatch.platform;

    const parsePlayUrl = source.urlPrefix + encodeURIComponent(parseTargetUrl);
    const parseProxyUrl = `/api/resolve/proxy?videoUrl=${encodeURIComponent(
      parseTargetUrl,
    )}&sourceId=${encodeURIComponent(source.id)}`;

    return {
      type: 'parse',
      playUrl: parsePlayUrl,
      format: 'other',
      proxyUrl: parseProxyUrl,
      parsePlayUrl,
      parseProxyUrl,
      videoHost: parseTargetHost,
      parseTargetUrl,
      parseTargetHost,
      parseTargetPlatform,
      sourceId: source.id,
    };
  }

  /**
   * 从采集源 share 页中提取真实播放直链。
   *
   * 这类 share 页内嵌播放器，页内 inline 脚本把真实地址写在变量里，常见形如：
   *   var main = "/20230925/29756_xxx/index.m3u8?sign=...";
   *   var url  = "https://.../index.m3u8";
   * 我们抓页面 HTML，正则抠出该地址并补全为绝对 URL，校验安全后返回。
   * 抠不到返回 null（由调用方回退到代理嵌入）。
   */
  private async resolvePreferredParseTargetUrl(
    rawUrl: string,
    context: ResolveEpisodeContext,
  ): Promise<OfficialEpisodeResolveResult | null> {
    // 已经是官方页面时仍统一交给解析线路，不允许媒体直链播放。
    const existingPlatform = this.getOfficialPlatform(rawUrl);
    if (existingPlatform) {
      return {
        platform: existingPlatform,
        url: rawUrl,
        title: this.cleanText(context.title),
        episode: this.cleanText(context.episodeName),
        source: 'official-input',
        score: Number.MAX_SAFE_INTEGER,
        episodeNumber: this.getEpisodeNumber(context) ?? undefined,
      };
    }

    const official = await this.resolveOfficialEpisode(context, rawUrl);
    if (official?.url) return official;

    const tencentUrl = await this.resolveTencentEpisodeUrl(context);
    if (tencentUrl) {
      return {
        platform: 'tencent',
        url: tencentUrl,
        title: this.cleanText(context.title),
        episode: this.cleanText(context.episodeName),
        source: 'tencent-fallback-search',
        score: 0,
        episodeNumber: this.getEpisodeNumber(context) ?? undefined,
      };
    }

    return null;
  }

  async resolveOfficialEpisode(
    context: ResolveEpisodeContext,
    rawUrl = '',
  ): Promise<OfficialEpisodeResolveResult | null> {
    const title = this.cleanText(context.title);
    if (!title) return null;

    const episodeNumber = this.getEpisodeNumber(context);
    const episodeName = this.cleanText(context.episodeName);

    const [
      tencentEpisodes,
      bilibiliEpisodes,
      tencent360Episodes,
      bilibili360Episodes,
      youkuEpisodes,
      youku360Episodes,
      mgtv360Episodes,
      iqiyiEpisodes,
      iqiyi360Episodes,
    ] = await Promise.all([
      this.findTencentOfficialEpisodes(title),
      this.findBilibiliOfficialEpisodes(title),
      this.findOfficialEpisodesVia360(title, 'tencent'),
      this.findOfficialEpisodesVia360(title, 'bilibili'),
      this.findYoukuOfficialEpisodes(title),
      this.findOfficialEpisodesVia360(title, 'youku'),
      this.findOfficialEpisodesVia360(title, 'mgtv'),
      this.findIqiyiOfficialEpisodes(title),
      this.findOfficialEpisodesVia360(title, 'iqiyi'),
    ]);

    const candidates = [
      ...tencentEpisodes,
      ...bilibiliEpisodes,
      ...tencent360Episodes,
      ...bilibili360Episodes,
      ...youkuEpisodes,
      ...youku360Episodes,
      ...mgtv360Episodes,
      ...iqiyiEpisodes,
      ...iqiyi360Episodes,
    ];
    if (!candidates.length) return null;
    const explicitPlatforms = this.inferSourcePreferredPlatforms(context, rawUrl);
    const preferredPlatforms = this.mergePreferredPlatforms(
      explicitPlatforms,
      this.infer360PreferredPlatforms(title, [
        tencent360Episodes,
        bilibili360Episodes,
        youku360Episodes,
        mgtv360Episodes,
        iqiyi360Episodes,
      ]),
    );

    let filtered = candidates.filter((candidate) =>
      this.isTitleMatch(candidate.title, title),
    );
    if (!filtered.length) filtered = candidates;
    const explicitCandidates = filtered.filter((candidate) =>
      explicitPlatforms.has(candidate.platform),
    );
    if (explicitCandidates.length) filtered = explicitCandidates;

    if (episodeNumber) {
      const exact = filtered.filter(
        (candidate) =>
          candidate.episodeNumber === episodeNumber ||
          this.looseEpisodeNumber(candidate.episode) === episodeNumber,
      );
      if (!exact.length) return null;
      filtered = exact;
    } else if (episodeName) {
      const exactLabel = filtered.filter(
        (candidate) =>
          this.normalizeCompare(candidate.episode) ===
          this.normalizeCompare(episodeName),
      );
      if (exactLabel.length) filtered = exactLabel;
    }

    const ranked = filtered
      .map((candidate) => ({
        ...candidate,
        score: this.officialCandidateScore(
          candidate,
          title,
          episodeNumber,
          preferredPlatforms,
        ),
      }))
      .filter((candidate) => this.getOfficialPlatform(candidate.url))
      .sort((a, b) => b.score - a.score);

    const best = ranked[0] ?? null;
    if (best) {
      this.logger.debug(
        `Official resolver picked ${best.platform} ${title} ${best.episode || episodeNumber || ''}: ${best.url}`,
      );
    }
    return best;
  }

  private isOfficialPlatformUrl(value: string): boolean {
    return (
      this.isTencentUrl(value) ||
      this.isBilibiliUrl(value) ||
      this.isYoukuUrl(value) ||
      this.isMgtvUrl(value) ||
      this.isIqiyiUrl(value)
    );
  }

  private getUrlHost(value: string): string {
    try {
      return new URL(value).host.toLowerCase();
    } catch {
      return '';
    }
  }

  private isTencentUrl(value: string): boolean {
    const host = this.getUrlHost(value);
    return host === 'v.qq.com' || host.endsWith('.v.qq.com');
  }

  private isBilibiliUrl(value: string): boolean {
    const host = this.getUrlHost(value);
    return (
      host === 'bilibili.com' ||
      host.endsWith('.bilibili.com') ||
      host === 'b23.tv' ||
      host.endsWith('.b23.tv')
    );
  }

  private isYoukuUrl(value: string): boolean {
    const host = this.getUrlHost(value);
    return host === 'youku.com' || host.endsWith('.youku.com');
  }

  private isMgtvUrl(value: string): boolean {
    const host = this.getUrlHost(value);
    return host === 'mgtv.com' || host.endsWith('.mgtv.com');
  }

  private isIqiyiUrl(value: string): boolean {
    const host = this.getUrlHost(value);
    return host === 'iqiyi.com' || host.endsWith('.iqiyi.com');
  }

  private getOfficialPlatform(rawUrl: string): OfficialPlatform | null {
    if (this.isTencentUrl(rawUrl)) return 'tencent';
    if (this.isBilibiliUrl(rawUrl)) return 'bilibili';
    if (this.isYoukuUrl(rawUrl)) return 'youku';
    if (this.isMgtvUrl(rawUrl)) return 'mgtv';
    if (this.isIqiyiUrl(rawUrl)) return 'iqiyi';
    return null;
  }

  private mergePreferredPlatforms(
    ...sets: Array<Set<OfficialPlatform>>
  ): Set<OfficialPlatform> {
    return new Set(sets.flatMap((set) => Array.from(set)));
  }

  private inferSourcePreferredPlatforms(
    context: ResolveEpisodeContext,
    rawUrl: string,
  ): Set<OfficialPlatform> {
    const official = this.getOfficialPlatform(rawUrl);
    if (official) return new Set([official]);

    const rawText = this.cleanText(context.sourceFrom).toLowerCase();
    const text = `${rawText} ${this.normalizeCompare(context.sourceFrom)}`;
    if (!text) return new Set();

    if (/(?:tencent|qq|vqq|qqvideo|tx|腾讯|騰訊)/i.test(text)) {
      return new Set(['tencent']);
    }
    if (/(?:bilibili|bili|b站|哔哩|嗶哩|biliplus)/i.test(text)) {
      return new Set(['bilibili']);
    }
    if (/(?:youku|优酷|優酷)/i.test(text)) {
      return new Set(['youku']);
    }
    if (/(?:mgtv|imgo|芒果)/i.test(text)) {
      return new Set(['mgtv']);
    }
    if (/(?:iqiyi|qiyi|爱奇艺|愛奇藝)/i.test(text)) {
      return new Set(['iqiyi']);
    }
    return new Set();
  }

  async listOfficialEpisodes(
    title: string,
    context: ResolveEpisodeContext = {},
  ): Promise<OfficialEpisodeResolveResult[]> {
    const cleanTitle = this.cleanText(title);
    if (!cleanTitle) return [];

    const [
      tencent,
      bilibili,
      tencent360,
      bilibili360,
      youku,
      youku360,
      mgtv360,
      iqiyi360,
      iqiyi,
    ] =
      await Promise.all([
      this.findTencentOfficialEpisodes(cleanTitle),
      this.findBilibiliOfficialEpisodes(cleanTitle),
      this.findOfficialEpisodesVia360(cleanTitle, 'tencent'),
      this.findOfficialEpisodesVia360(cleanTitle, 'bilibili'),
      this.findYoukuOfficialEpisodes(cleanTitle),
      this.findOfficialEpisodesVia360(cleanTitle, 'youku'),
      this.findOfficialEpisodesVia360(cleanTitle, 'mgtv'),
      this.findOfficialEpisodesVia360(cleanTitle, 'iqiyi'),
      this.findIqiyiOfficialEpisodes(cleanTitle),
    ]);

    const rawGroups = [
      tencent,
      bilibili,
      tencent360,
      bilibili360,
      youku,
      youku360,
      mgtv360,
      iqiyi,
      iqiyi360,
    ].filter((group) => group.length > 0);
    const byPlatform = new Map<OfficialPlatform, OfficialEpisodeResolveResult[]>();
    for (const group of rawGroups) {
      const platform = group[0]?.platform;
      if (!platform) continue;
      const merged = byPlatform.get(platform) ?? [];
      merged.push(...group);
      byPlatform.set(platform, merged);
    }
    const groups = [...byPlatform.values()]
      .map((group) => this.normalizeOfficialEpisodes(group, cleanTitle))
      .filter((group) => group.length > 0);
    if (!groups.length) return [];

    const explicitPlatforms = this.inferSourcePreferredPlatforms(context, '');
    const preferredPlatforms = this.mergePreferredPlatforms(
      explicitPlatforms,
      this.infer360PreferredPlatforms(cleanTitle, [
        tencent360,
        bilibili360,
        youku360,
        mgtv360,
        iqiyi360,
      ]),
    );

    const explicitGroups = groups.filter((episodes) =>
      explicitPlatforms.has(episodes[0].platform),
    );
    return (explicitGroups.length ? explicitGroups : groups)
      .map((episodes) => ({
        episodes,
        score: this.officialEpisodeListScore(
          episodes,
          cleanTitle,
          preferredPlatforms,
        ),
      }))
      .sort((a, b) =>
        explicitGroups.length
          ? b.episodes.length - a.episodes.length || b.score - a.score
          : b.score - a.score,
      )[0].episodes;
  }

  private async findTencentOfficialEpisodes(
    title: string,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const cacheKey = `tencent:${this.normalizeCompare(title)}`;
    const cached = this.getCachedOfficialEpisodes(cacheKey);
    if (cached) return cached;

    for (const variant of this.titleSearchVariants(title)) {
      const episodes = await this.findTencentOfficialEpisodesOnce(
        variant,
        title,
      );
      if (episodes.length) {
        this.setCachedOfficialEpisodes(cacheKey, episodes);
        return episodes;
      }
    }

    return [];
  }

  private async findTencentOfficialEpisodesOnce(
    query: string,
    originalTitle: string,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const data = await this.fetchTencentSearch(query);
    if (!data) return [];

    const episodes = this.extractTencentEpisodesFromSearch(data, originalTitle);
    const officialMaxEpisode = episodes.reduce(
      (max, item) => Math.max(max, item.episodeNumber ?? 0),
      0,
    );
    const series = this.extractTencentSeriesFromSearch(data, query);
    const merged = [...episodes];

    for (const item of series.slice(0, 3)) {
      const coverEpisodes = await this.buildTencentCoverEpisodes(item);
      if (!coverEpisodes.length) continue;

      merged.push(...coverEpisodes);
      let normalized = this.normalizeOfficialEpisodes(merged, originalTitle);
      if (officialMaxEpisode > 0) {
        normalized = normalized.filter(
          (episode) =>
            !episode.episodeNumber ||
            episode.episodeNumber <= officialMaxEpisode,
        );
      }
      if (
        normalized.length > episodes.length ||
        normalized.some((episode) => this.isTitleMatch(episode.title, originalTitle))
      ) {
        return normalized;
      }
    }

    return this.normalizeOfficialEpisodes(episodes, originalTitle);
  }

  private async fetchTencentSearch(query: string): Promise<unknown | null> {
    const cleanQuery = this.cleanText(query);
    if (!cleanQuery) return null;

    const body = JSON.stringify({
      version: '25080201',
      clientType: 1,
      filterValue: '',
      uuid: Date.now().toString(36),
      retry: 0,
      query: cleanQuery,
      pagenum: 0,
      pagesize: 30,
      queryFrom: 0,
      searchDatakey: '',
      transInfo: '',
      isneedQc: true,
      preQid: '',
      adClientInfo: '',
      featureList: [
        'DEFAULT_FEFEATURE',
        'PC_SHORT_VIDEOS_WATERFALL',
        'PC_WANT_EPISODE_V2',
        'PC_WANT_EPISODE',
      ],
    });

    const timeout = this.config.resolveProxyTimeout;
    try {
      const upstream = await request(TENCENT_SEARCH_API, {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          origin: 'https://v.qq.com',
          referer: 'https://v.qq.com/',
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'application/json, text/plain, */*',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        return null;
      }
      const text = (await upstream.body.text()).replace(/^\uFEFF/, '');
      return text.trim() ? (JSON.parse(text) as unknown) : null;
    } catch (err) {
      this.logger.warn(
        `Tencent official search failed ${cleanQuery}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private extractTencentSeriesFromSearch(
    data: unknown,
    title: string,
  ): TencentSeriesSearchResult[] {
    const titleNeedle = this.normalizeCompare(title);
    const seen = new Set<string>();
    const output: TencentSeriesSearchResult[] = [];

    for (const item of this.collectAllObjects(data)) {
      const videoInfo = this.prop(item, 'videoInfo');
      if (!this.isObject(videoInfo)) continue;

      const coverDoc = this.prop(videoInfo, 'coverDoc');
      const videoDoc = this.prop(videoInfo, 'videoDoc');
      let cid = this.firstTextValue(
        this.prop(coverDoc, 'cid'),
        this.prop(videoInfo, 'cid'),
        this.prop(videoInfo, 'coverId'),
        this.prop(videoDoc, 'cid'),
      );
      if (!cid && this.numberValue(this.path(item, 'doc', 'dataType')) === 2) {
        cid = this.firstTextValue(this.path(item, 'doc', 'id'));
      }
      if (!cid || seen.has(cid)) continue;

      const itemTitle = this.firstTextValue(
        this.prop(videoInfo, 'seriesTitle'),
        this.prop(coverDoc, 'title'),
        this.prop(coverDoc, 'coverTitle'),
        this.prop(videoInfo, 'title'),
      );
      if (itemTitle.length < 2) continue;
      if (TENCENT_SHORT_VIDEO_TITLE_PATTERN.test(itemTitle)) continue;

      const compare = this.normalizeCompare(itemTitle);
      if (
        titleNeedle &&
        compare &&
        !compare.includes(titleNeedle) &&
        !titleNeedle.includes(compare)
      ) {
        continue;
      }

      seen.add(cid);
      const cover = this.firstHttpUrl(
        this.prop(coverDoc, 'imgUrl'),
        this.prop(videoInfo, 'imgUrl'),
        this.path(videoInfo, 'ipRichInfo', 'richBgUrl'),
        this.prop(videoDoc, 'imgUrl'),
      );
      output.push({
        cid,
        title: itemTitle,
        cover,
        score: this.titleMatchScore(itemTitle, title),
      });
    }

    return output.sort((a, b) => b.score - a.score);
  }

  private extractTencentEpisodesFromSearch(
    data: unknown,
    title: string,
  ): OfficialEpisodeResolveResult[] {
    const output: OfficialEpisodeResolveResult[] = [];

    for (const item of this.collectTencentSearchItems(data)) {
      const videoInfo = this.prop(item, 'videoInfo');
      if (!this.isObject(videoInfo)) continue;

      const coverDoc = this.prop(videoInfo, 'coverDoc');
      const videoDoc = this.prop(videoInfo, 'videoDoc');
      const itemTitle = this.firstTextValue(
        this.prop(videoInfo, 'title'),
        this.prop(videoInfo, 'seriesTitle'),
        this.prop(coverDoc, 'title'),
        this.prop(coverDoc, 'coverTitle'),
        this.prop(item, 'title'),
      );
      if (itemTitle && !this.isTitleMatch(itemTitle, title)) continue;

      let cid = this.firstTextValue(
        this.prop(coverDoc, 'cid'),
        this.prop(videoInfo, 'cid'),
        this.prop(videoInfo, 'coverId'),
        this.prop(videoDoc, 'cid'),
      );
      if (!cid && this.numberValue(this.path(item, 'doc', 'dataType')) === 2) {
        cid = this.firstTextValue(this.path(item, 'doc', 'id'));
      }
      this.collectTencentEpisodeItems(
        videoInfo,
        output,
        itemTitle || title,
        cid,
      );
    }

    return this.normalizeOfficialEpisodes(output, title);
  }

  private collectTencentEpisodeItems(
    node: unknown,
    output: OfficialEpisodeResolveResult[],
    seriesTitle: string,
    cid: string,
  ): void {
    if (Array.isArray(node)) {
      for (const child of node) {
        this.collectTencentEpisodeItems(child, output, seriesTitle, cid);
      }
      return;
    }
    if (!this.isObject(node)) return;

    const list = this.prop(node, 'episodeInfoList');
    if (Array.isArray(list)) {
      const total = this.maxEpisodeNumber(list) || list.length;
      for (const item of list) {
        const rawEpisode = this.firstTextValue(
          this.prop(item, 'title'),
          this.prop(item, 'titleSuffix'),
        );
        const episodeNumber = this.getEpisodeNumberFromText(rawEpisode);
        if (!episodeNumber) continue;

        const vid = this.firstTextValue(this.prop(item, 'id'));
        let url = this.normalizeHttpUrl(this.prop(item, 'url'));
        if (!url && cid && vid) {
          url = `https://v.qq.com/x/cover/${cid}/${vid}.html`;
        }
        if (!url) continue;

        output.push({
          platform: 'tencent',
          url,
          title: seriesTitle,
          episode: this.episodeLabel(episodeNumber),
          source: 'tencent-episode-list',
          score: 0,
          cover: this.normalizeHttpUrl(this.prop(item, 'imgUrl')),
          episodeNumber,
          totalEpisodes: total,
        });
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (key !== 'episodeInfoList') {
        this.collectTencentEpisodeItems(value, output, seriesTitle, cid);
      }
    }
  }

  private async buildTencentCoverEpisodes(
    series: TencentSeriesSearchResult,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const ids = await this.getTencentVideoIds({
      title: series.title,
      cid: series.cid,
      coverUrl: `https://v.qq.com/x/cover/${series.cid}.html`,
    });
    const total = ids.length;
    return ids.map((vid, index) => {
      const episodeNumber = index + 1;
      return {
        platform: 'tencent' as const,
        url: `https://v.qq.com/x/cover/${series.cid}/${vid}.html`,
        title: series.title,
        episode: this.episodeLabel(episodeNumber),
        source: 'tencent-cover-list',
        score: series.score,
        cover: series.cover,
        episodeNumber,
        totalEpisodes: total,
      };
    });
  }

  private async findBilibiliOfficialEpisodes(
    title: string,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const cacheKey = `bilibili:${this.normalizeCompare(title)}`;
    const cached = this.getCachedOfficialEpisodes(cacheKey);
    if (cached) return cached;

    for (const variant of this.titleSearchVariants(title)) {
      const data = await this.fetchBilibiliSearchAll(variant);
      if (!data) continue;

      const media = this.extractBilibiliMedia(data, variant);
      for (const item of media.slice(0, 4)) {
        const episodes = await this.buildBilibiliSeasonEpisodes(item);
        if (episodes.length) {
          this.setCachedOfficialEpisodes(cacheKey, episodes);
          return episodes;
        }
      }

      const videos = this.extractBilibiliVideoEpisodesFromSearch(data, variant);
      if (videos.length) {
        const normalized = this.normalizeOfficialEpisodes(videos, title);
        this.setCachedOfficialEpisodes(cacheKey, normalized);
        return normalized;
      }
    }

    return [];
  }

  private async fetchBilibiliSearchAll(query: string): Promise<unknown | null> {
    const cleanQuery = this.cleanText(query);
    if (!cleanQuery) return null;

    const url = `https://api.bilibili.com/x/web-interface/search/all/v2?keyword=${encodeURIComponent(
      cleanQuery,
    )}&page=1`;
    const timeout = this.config.resolveProxyTimeout;
    try {
      const upstream = await request(url, {
        method: 'GET',
        headers: {
          referer: 'https://search.bilibili.com/',
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'application/json, text/plain, */*',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        return null;
      }
      const text = await upstream.body.text();
      const data = text.trim() ? (JSON.parse(text) as unknown) : null;
      return this.numberValue(this.path(data, 'code'), -1) === 0 ? data : null;
    } catch (err) {
      this.logger.warn(
        `Bilibili official search failed ${cleanQuery}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private extractBilibiliMedia(
    data: unknown,
    title: string,
  ): BilibiliMediaSearchResult[] {
    const titleNeedle = this.normalizeCompare(title);
    const output: BilibiliMediaSearchResult[] = [];

    for (const item of this.collectBilibiliGroup(
      data,
      'media_bangumi',
      'media_ft',
    )) {
      const itemTitle = this.cleanBiliTitle(
        this.firstTextValue(this.prop(item, 'title'), this.prop(item, 'org_title')),
      );
      if (!itemTitle || this.normalizeCompare(itemTitle) !== titleNeedle) {
        continue;
      }

      const seasonId = this.numberValue(
        this.prop(item, 'season_id'),
        this.numberValue(this.prop(item, 'pgc_season_id')),
      );
      if (seasonId <= 0) continue;

      output.push({
        seasonId,
        title: itemTitle,
        cover: this.normalizeHttpUrl(this.prop(item, 'cover')),
        episodeSize: this.numberValue(this.prop(item, 'ep_size')),
      });
    }

    return output;
  }

  private async buildBilibiliSeasonEpisodes(
    media: BilibiliMediaSearchResult,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const url = `https://api.bilibili.com/pgc/view/web/season?season_id=${media.seasonId}`;
    const timeout = this.config.resolveProxyTimeout;
    try {
      const upstream = await request(url, {
        method: 'GET',
        headers: {
          referer: 'https://www.bilibili.com/',
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'application/json, text/plain, */*',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        return [];
      }
      const text = await upstream.body.text();
      const data = text.trim() ? (JSON.parse(text) as unknown) : null;
      const season = this.path(data, 'result');
      const episodes = this.path(season, 'episodes');
      if (!Array.isArray(episodes) || !episodes.length) return [];

      const title = this.firstTextValue(this.prop(season, 'title'), media.title);
      const seasonCover =
        this.normalizeHttpUrl(this.prop(season, 'cover')) || media.cover;
      const total = Math.max(media.episodeSize, episodes.length);
      const output: OfficialEpisodeResolveResult[] = [];

      for (const item of episodes) {
        const sectionType = this.numberValue(this.prop(item, 'section_type'), 0);
        if (sectionType !== 0) continue;

        let episodeNumber =
          this.getEpisodeNumberFromText(this.firstTextValue(this.prop(item, 'title'))) ??
          this.getEpisodeNumberFromText(
            this.firstTextValue(this.prop(item, 'show_title')),
          ) ??
          this.getEpisodeNumberFromText(
            this.firstTextValue(this.prop(item, 'share_copy')),
          );
        if (!episodeNumber) episodeNumber = output.length + 1;

        const epId = this.numberValue(
          this.prop(item, 'ep_id'),
          this.numberValue(this.prop(item, 'id')),
        );
        let episodeUrl = this.firstHttpUrl(
          this.prop(item, 'link'),
          this.prop(item, 'share_url'),
        );
        if (!episodeUrl && epId > 0) {
          episodeUrl = `https://www.bilibili.com/bangumi/play/ep${epId}`;
        }
        if (!episodeUrl) continue;

        const episodeTitle =
          this.firstTextValue(this.prop(item, 'show_title')) ||
          this.episodeLabel(episodeNumber);

        output.push({
          platform: 'bilibili',
          url: episodeUrl,
          title,
          episode: episodeTitle,
          source: 'bilibili-season-list',
          score: 0,
          cover:
            this.normalizeHttpUrl(this.prop(item, 'cover')) || seasonCover,
          episodeNumber,
          totalEpisodes: total,
        });
      }

      return this.normalizeOfficialEpisodes(output, media.title);
    } catch (err) {
      this.logger.warn(
        `Bilibili season fetch failed ${media.seasonId}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  private extractBilibiliVideoEpisodesFromSearch(
    data: unknown,
    title: string,
  ): OfficialEpisodeResolveResult[] {
    const titleNeedle = this.normalizeCompare(title);
    const output: OfficialEpisodeResolveResult[] = [];

    for (const item of this.collectBilibiliGroup(data, 'video')) {
      const itemTitle = this.cleanBiliTitle(this.firstTextValue(this.prop(item, 'title')));
      const bvid = this.firstTextValue(this.prop(item, 'bvid'));
      if (!itemTitle || !bvid) continue;

      const noiseText = `${itemTitle} ${this.firstTextValue(
        this.prop(item, 'description'),
      )} ${this.firstTextValue(this.prop(item, 'tag'))}`;
      if (BILI_NOISE_PATTERN.test(noiseText) || EPISODE_RANGE_PATTERN.test(noiseText)) {
        continue;
      }

      const episodeNumber = this.getEpisodeNumberFromText(itemTitle);
      const noEpisodeTitle = this.normalizeCompare(
        itemTitle
          .replace(/\u7b2c\s*\d{1,4}\s*[\u96c6\u8bdd\u671f\u56de]/g, '')
          .replace(/\d{1,4}\s*[\u96c6\u8bdd\u671f\u56de]/g, ''),
      );
      const titleOk =
        this.normalizeCompare(itemTitle) === titleNeedle ||
        noEpisodeTitle === titleNeedle;
      if (!titleOk || !episodeNumber) continue;

      output.push({
        platform: 'bilibili',
        url: `https://www.bilibili.com/video/${bvid}/`,
        title: noEpisodeTitle ? title : itemTitle,
        episode: this.episodeLabel(episodeNumber),
        source: 'bilibili-video-search',
        score: 0,
        cover: this.normalizeHttpUrl(this.prop(item, 'pic')),
        episodeNumber,
      });
    }

    return output;
  }

  private async findYoukuOfficialEpisodes(
    title: string,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const cacheKey = `youku:${this.normalizeCompare(title)}`;
    const cached = this.getCachedOfficialEpisodes(cacheKey);
    if (cached) return cached;

    for (const variant of this.titleSearchVariants(title)) {
      const series = await this.findYoukuSeries(variant, title);
      for (const item of series.slice(0, 3)) {
        const episodes = await this.buildYoukuEpisodes(item);
        if (!episodes.length) continue;

        const normalized = this.normalizeOfficialEpisodes(episodes, title);
        this.setCachedOfficialEpisodes(cacheKey, normalized);
        return normalized;
      }
    }

    return [];
  }

  private async findYoukuSeries(
    query: string,
    expectedTitle: string,
  ): Promise<YoukuSeriesSearchResult[]> {
    const data = await this.fetchYoukuSearch(query);
    if (!data) return [];

    const list = this.path(data, 'pageComponentList');
    if (!Array.isArray(list)) return [];

    const seen = new Set<string>();
    const output: YoukuSeriesSearchResult[] = [];
    for (const component of list) {
      const commonData = this.prop(component, 'commonData');
      if (!this.isObject(commonData)) continue;

      const title = this.firstTextValue(
        this.path(commonData, 'titleDTO', 'displayName'),
        this.prop(commonData, 'title'),
        this.prop(commonData, 'realTitle'),
        this.prop(commonData, 'realShowName'),
      );
      if (!title || title.length > 60) continue;
      if (!this.isTitleMatch(title, expectedTitle)) continue;

      const showId = this.firstTextValue(
        this.prop(commonData, 'realShowId'),
        this.prop(commonData, 'showId'),
      );
      if (!showId || seen.has(showId)) continue;

      const totalEpisodes = this.numberValue(this.prop(commonData, 'episodeTotal'));
      const feature = this.firstTextValue(this.prop(commonData, 'feature'));
      if (totalEpisodes <= 0 && !feature) continue;

      seen.add(showId);
      const firstEpisodeUrl =
        (await this.resolveYoukuFirstEpisode(showId)) ||
        `https://list.youku.com/show/id_z${showId}.html`;
      const cover = this.firstHttpUrl(
        this.path(commonData, 'posterDTO', 'vThumbUrl'),
        this.path(commonData, 'posterDTO', 'hThumbUrl'),
        this.prop(commonData, 'thumbUrl'),
        this.prop(commonData, 'rImg'),
      );
      const searchEpisodes = this.extractYoukuSearchEpisodes(
        component,
        title,
        cover,
        totalEpisodes,
      );

      output.push({
        showId,
        title,
        cover,
        firstEpisodeUrl,
        totalEpisodes,
        score:
          this.titleMatchScore(title, expectedTitle) +
          Math.min(totalEpisodes, 120) +
          700 -
          output.length,
        searchEpisodes,
      });
    }

    return output.sort((a, b) => b.score - a.score);
  }

  private async fetchYoukuSearch(query: string): Promise<unknown | null> {
    const cleanQuery = this.cleanText(query);
    if (!cleanQuery) return null;

    const params = new URLSearchParams({
      keyword: cleanQuery,
      pg: '1',
      pz: '20',
      aaid: '1234',
    });
    const timeout = this.config.resolveProxyTimeout;
    try {
      const upstream = await request(`${YOUKU_SEARCH_API}?${params.toString()}`, {
        method: 'GET',
        headers: {
          referer: 'https://www.youku.com/',
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'application/json, text/plain, */*',
          'accept-language': 'zh-CN,zh;q=0.9',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        return null;
      }
      const text = (await upstream.body.text()).replace(/^\uFEFF/, '');
      return text.trim() ? (JSON.parse(text) as unknown) : null;
    } catch (err) {
      this.logger.warn(
        `Youku official search failed ${cleanQuery}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private async resolveYoukuFirstEpisode(showId: string): Promise<string> {
    const cleanShowId = this.cleanText(showId);
    if (!cleanShowId) return '';

    const url = `https://list.youku.com/show/id_z${cleanShowId}.html`;
    const resolved = await this.resolveHttpRedirect(url, 'https://www.youku.com/');
    return this.normalizeYoukuVideoUrl(resolved || url);
  }

  private async resolveHttpRedirect(
    rawUrl: string,
    referer: string,
  ): Promise<string> {
    let current = this.normalizeHttpUrl(rawUrl);
    if (!current) return '';

    const timeout = this.config.resolveProxyTimeout;
    for (let i = 0; i < 5; i += 1) {
      try {
        const upstream = await request(current, {
          method: 'HEAD',
          headers: {
            referer,
            'user-agent': OFFICIAL_USER_AGENT,
            accept: '*/*',
          },
          headersTimeout: timeout,
          bodyTimeout: timeout,
        });
        const location = this.firstTextValue(upstream.headers.location);
        if (
          upstream.statusCode >= 300 &&
          upstream.statusCode < 400 &&
          location
        ) {
          current = new URL(location, current).toString();
          continue;
        }
        return current;
      } catch {
        return current;
      }
    }

    return current;
  }

  private async buildYoukuEpisodes(
    series: YoukuSeriesSearchResult,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const entryUrl = this.normalizeHttpUrl(series.firstEpisodeUrl);
    if (!entryUrl) return [];

    const html = await this.fetchOfficialHtml(entryUrl, 'https://www.youku.com/');
    const vids = this.extractYoukuEpisodeVids(html, entryUrl);
    if (!vids.length && !series.searchEpisodes.length) return [];

    const total = Math.max(series.totalEpisodes, vids.length);
    const pageEpisodes = vids.slice(0, 120).map((vid, index) => {
      const episodeNumber = index + 1;
      return {
        platform: 'youku' as const,
        url: `https://v.youku.com/v_show/id_${vid}.html`,
        title: series.title,
        episode: this.episodeLabel(episodeNumber),
        source: 'youku-page-html',
        score: series.score,
        cover: series.cover,
        episodeNumber,
        totalEpisodes: total,
      };
    });
    return this.normalizeOfficialEpisodes(
      [...pageEpisodes, ...series.searchEpisodes],
      series.title,
    );
  }

  private extractYoukuSearchEpisodes(
    component: unknown,
    title: string,
    cover: string,
    totalEpisodes: number,
  ): OfficialEpisodeResolveResult[] {
    const list = this.path(component, 'componentMap', '1035', 'data');
    if (!Array.isArray(list)) return [];

    const output: OfficialEpisodeResolveResult[] = [];
    for (const item of list) {
      const episodeNumber = this.numberValue(this.prop(item, 'displayName'));
      const vid = this.firstTextValue(this.prop(item, 'videoId'));
      if (episodeNumber <= 0 || !YOUKU_VID_PATTERN.test(vid)) continue;
      output.push({
        platform: 'youku',
        url: `https://v.youku.com/v_show/id_${vid}.html`,
        title,
        episode: this.episodeLabel(episodeNumber),
        source: 'youku-search-episode-list',
        score: 0,
        cover,
        episodeNumber,
        totalEpisodes,
      });
    }
    return output;
  }

  private async fetchOfficialHtml(url: string, referer: string): Promise<string> {
    const target = this.normalizeHttpUrl(url);
    if (!target) return '';

    const timeout = this.config.resolveProxyTimeout;
    try {
      const upstream = await request(target, {
        method: 'GET',
        headers: {
          referer,
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        return '';
      }
      return await upstream.body.text();
    } catch (err) {
      this.logger.warn(
        `Official page fetch failed ${target}: ${(err as Error).message}`,
      );
      return '';
    }
  }

  private extractYoukuEpisodeVids(html: string, entryUrl: string): string[] {
    const seen = new Set<string>();
    const output: string[] = [];
    const add = (value?: string) => {
      const raw = this.cleanText(value);
      if (!raw || !YOUKU_VID_PATTERN.test(raw)) return;
      const key = raw.replace(/=+$/, '');
      if (!key || seen.has(key)) return;
      seen.add(key);
      output.push(raw);
    };

    const entryVid = entryUrl.match(/\/v_show\/id_([A-Za-z0-9=_-]+)/i)?.[1];
    add(entryVid);

    for (const match of html.matchAll(
      /"videoId"\s*:\s*"(X[A-Za-z0-9=_-]{6,80})"/g,
    )) {
      if (output.length >= 200) break;
      add(match[1]);
    }
    for (const match of html.matchAll(
      /\/v_show\/id_(X[A-Za-z0-9=_-]{6,80})(?:\.html)?/g,
    )) {
      if (output.length >= 200) break;
      add(match[1]);
    }
    if (output.length < 3) {
      for (const match of html.matchAll(/"(X[A-Za-z0-9=_-]{6,80}={0,2})"/g)) {
        if (output.length >= 200) break;
        add(match[1]);
      }
    }

    return output;
  }

  private async findOfficialEpisodesVia360(
    title: string,
    platform: OfficialPlatform,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const cacheKey = `360:${platform}:${this.normalizeCompare(title)}`;
    const cached = this.getCachedOfficialEpisodes(cacheKey);
    if (cached) return cached;

    for (const variant of this.titleSearchVariants(title)) {
      const episodes = await this.findOfficialEpisodesVia360Once(
        variant,
        title,
        platform,
      );
      if (episodes.length) {
        this.setCachedOfficialEpisodes(cacheKey, episodes);
        return episodes;
      }
    }

    return [];
  }

  private async findIqiyiOfficialEpisodes(
    title: string,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const cacheKey = `iqiyi:${this.normalizeCompare(title)}`;
    const cached = this.getCachedOfficialEpisodes(cacheKey);
    if (cached) return cached;

    for (const variant of this.titleSearchVariants(title)) {
      const params = new URLSearchParams({
        if: 'html5',
        key: variant,
        pageNum: '1',
        pageSize: '20',
        video_allow_3rd: '1',
      });
      const search = await this.fetchOfficialJson(
        `${IQIYI_SEARCH_API}?${params.toString()}`,
        'https://so.iqiyi.com/',
      );
      const docs = this.path(search, 'data', 'docinfos');
      if (!Array.isArray(docs)) continue;

      const albums = docs
        .map((doc) => this.prop(doc, 'albumDocInfo'))
        .filter((album) => this.isObject(album));
      const album = albums.find((item) =>
        this.isTitleMatch(this.cleanText(this.prop(item, 'albumTitle')), title),
      );
      if (!album) continue;

      const albumId = this.cleanText(this.prop(album, 'albumId'));
      if (!/^\d+$/.test(albumId)) continue;
      const listParams = new URLSearchParams({
        aid: albumId,
        page: '1',
        size: '200',
      });
      const listing = await this.fetchOfficialJson(
        `${IQIYI_EPISODE_API}?${listParams.toString()}`,
        'https://www.iqiyi.com/',
      );
      const rows = this.path(listing, 'data', 'epsodelist');
      if (!Array.isArray(rows)) continue;

      const albumTitle =
        this.cleanText(this.prop(album, 'albumTitle')) || title;
      const albumCover = this.normalizeHttpUrl(this.prop(album, 'albumVImage'));
      const episodes = rows.flatMap((row, index) => {
        const url = this.normalizeOfficialPageUrl(
          this.prop(row, 'playUrl'),
          'iqiyi',
        );
        if (!url) return [];
        const episodeNumber =
          Number(this.prop(row, 'order')) ||
          this.getEpisodeNumberFromText(this.cleanText(this.prop(row, 'name'))) ||
          index + 1;
        return [{
          platform: 'iqiyi' as const,
          url,
          title: albumTitle,
          episode:
            this.cleanText(this.prop(row, 'shortTitle')) ||
            this.episodeLabel(episodeNumber),
          source: 'iqiyi-avlist',
          score: 200,
          cover:
            this.normalizeHttpUrl(this.prop(row, 'imageUrl')) || albumCover,
          episodeNumber,
          totalEpisodes: rows.length,
        }];
      });
      const normalized = this.normalizeOfficialEpisodes(episodes, title);
      if (normalized.length) {
        this.setCachedOfficialEpisodes(cacheKey, normalized);
        return normalized;
      }
    }
    return [];
  }

  private async fetchOfficialJson(
    url: string,
    referer: string,
  ): Promise<unknown | null> {
    try {
      const upstream = await request(url, {
        method: 'GET',
        headers: {
          referer,
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'application/json, text/plain, */*',
          'accept-language': 'zh-CN,zh;q=0.9',
        },
        headersTimeout: this.config.resolveProxyTimeout,
        bodyTimeout: this.config.resolveProxyTimeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) return null;
      const text = await upstream.body.text();
      return text.trim() ? (JSON.parse(text) as unknown) : null;
    } catch (err) {
      this.logger.warn(`Official JSON request failed ${url}: ${(err as Error).message}`);
      return null;
    }
  }

  private async findOfficialEpisodesVia360Once(
    query: string,
    expectedTitle: string,
    platform: OfficialPlatform,
  ): Promise<OfficialEpisodeResolveResult[]> {
    const data = await this.fetch360Search(query);
    if (!data) return [];

    const rows = this.collect360Rows(data);
    let bestRow: unknown = null;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const row of rows) {
      const rowTitle = this.clean360Title(this.prop(row, 'titleTxt'));
      if (!rowTitle || !this.isTitleMatch(rowTitle, expectedTitle)) continue;
      if (!this.rowMatches360Platform(row, platform)) continue;

      const links = this.pick360PlaylinksForPlatform(row, platform);
      if (!links.length) continue;

      const score =
        this.titleMatchScore(rowTitle, expectedTitle) +
        Math.min(links.length, 120) +
        (this.normalizeCompare(rowTitle) === this.normalizeCompare(expectedTitle)
          ? 200
          : 0);
      if (score > bestScore) {
        bestScore = score;
        bestRow = row;
      }
    }

    if (!bestRow) return [];

    const showName = this.clean360Title(this.prop(bestRow, 'titleTxt'));
    const cover = this.normalizeHttpUrl(this.prop(bestRow, 'cover'));
    const links = this.pick360PlaylinksForPlatform(bestRow, platform);
    const output: OfficialEpisodeResolveResult[] = [];
    const total = links.length;

    for (const link of links) {
      const rawUrl = this.isObject(link)
        ? this.firstTextValue(
            this.prop(link, 'url'),
            this.prop(link, 'href'),
            this.prop(link, 'playUrl'),
          )
        : this.cleanText(link);
      const url = this.normalizeOfficialPageUrl(rawUrl, platform);
      if (!url) continue;

      const label = this.isObject(link)
        ? this.firstTextValue(
            this.prop(link, 'name'),
            this.prop(link, 'title'),
            this.prop(link, 'episode'),
          )
        : '';
      const episodeNumber =
        this.getEpisodeNumberFromText(label) ?? output.length + 1;

      output.push({
        platform,
        url,
        title: showName || expectedTitle,
        episode: label || this.episodeLabel(episodeNumber),
        source: `360-${platform}`,
        score: bestScore,
        cover,
        episodeNumber,
        totalEpisodes: total,
      });
    }

    return this.normalizeOfficialEpisodes(output, expectedTitle);
  }

  private async fetch360Search(query: string): Promise<unknown | null> {
    const cleanQuery = this.cleanText(query);
    if (!cleanQuery) return null;

    const params = new URLSearchParams({
      force_v: '1',
      kw: cleanQuery,
      pageno: '1',
      v_ap: '1',
      tab: 'all',
    });
    const timeout = this.config.resolveProxyTimeout;
    try {
      const upstream = await request(`${KAN360_SEARCH_API}?${params.toString()}`, {
        method: 'GET',
        headers: {
          referer: 'https://so.360kan.com/',
          'user-agent': OFFICIAL_USER_AGENT,
          accept: 'application/json, text/plain, */*',
          'accept-language': 'zh-CN,zh;q=0.9',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
        return null;
      }
      const text = (await upstream.body.text()).replace(/^\uFEFF/, '');
      return text.trim() ? (JSON.parse(text) as unknown) : null;
    } catch (err) {
      this.logger.warn(
        `360 official URL search failed ${cleanQuery}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private collect360Rows(data: unknown): unknown[] {
    const output: unknown[] = [];
    const keys = ['longData', 'zongyiData', 'movieData', 'data'];
    for (const key of keys) {
      const section = key === 'data' ? this.path(data, 'data') : this.path(data, 'data', key);
      const rows = this.isObject(section) ? this.prop(section, 'rows') : section;
      if (Array.isArray(rows)) output.push(...rows);
    }
    return output;
  }

  private clean360Title(value: unknown): string {
    return this.cleanText(value).replace(/<\/?b>/gi, '').trim();
  }

  private platformAlias(platform: OfficialPlatform): string {
    if (platform === 'tencent') return 'qq';
    if (platform === 'iqiyi') return 'qiyi';
    if (platform === 'mgtv') return 'imgo';
    return platform;
  }

  private rowMatches360Platform(row: unknown, platform: OfficialPlatform): boolean {
    const want = platform.toLowerCase();
    const alias = this.platformAlias(platform);
    const vipSite = this.prop(row, 'vipSite');
    if (Array.isArray(vipSite)) {
      for (const item of vipSite) {
        const value = this.cleanText(item).toLowerCase();
        if (value === want || value === alias) return true;
      }
    }

    for (const key of ['playlinks', 'seriesPlaylinksByPlatform']) {
      const group = this.prop(row, key);
      if (!this.isObject(group)) continue;
      for (const itemKey of Object.keys(group)) {
        const value = itemKey.toLowerCase();
        if (value === want || value === alias) return true;
      }
    }

    return this.pick360PlaylinksForPlatform(row, platform).some((link) => {
      const raw = this.isObject(link)
        ? this.firstTextValue(
            this.prop(link, 'url'),
            this.prop(link, 'href'),
            this.prop(link, 'playUrl'),
          )
        : this.cleanText(link);
      return Boolean(this.normalizeOfficialPageUrl(raw, platform));
    });
  }

  private pick360PlaylinksForPlatform(
    row: unknown,
    platform: OfficialPlatform,
  ): unknown[] {
    const want = platform.toLowerCase();
    const alias = this.platformAlias(platform);
    const byPlatform = this.prop(row, 'seriesPlaylinksByPlatform');
    if (this.isObject(byPlatform)) {
      const aliasLinks = this.prop(byPlatform, alias);
      if (Array.isArray(aliasLinks) && aliasLinks.length) return aliasLinks;
      const namedLinks = this.prop(byPlatform, want);
      if (Array.isArray(namedLinks) && namedLinks.length) return namedLinks;
    }

    const seriesLinks = this.prop(row, 'seriesPlaylinks');
    if (Array.isArray(seriesLinks) && seriesLinks.length) {
      const filtered = seriesLinks.filter((link) => {
        const raw = this.isObject(link)
          ? this.firstTextValue(
              this.prop(link, 'url'),
              this.prop(link, 'href'),
              this.prop(link, 'playUrl'),
            )
          : this.cleanText(link);
        return Boolean(this.normalizeOfficialPageUrl(raw, platform));
      });
      if (filtered.length) return filtered;
    }

    const playlinks = this.prop(row, 'playlinks');
    if (this.isObject(playlinks)) {
      const direct = this.prop(playlinks, alias) ?? this.prop(playlinks, want);
      if (direct) return Array.isArray(direct) ? direct : [direct];
    }

    return [];
  }

  private normalizeOfficialPageUrl(
    rawValue: unknown,
    platform: OfficialPlatform,
  ): string {
    let url = this.normalizeHttpUrl(this.stripReferParams(rawValue));
    if (!url) return '';
    url = this.normalizeYoukuVideoUrl(url);
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:') {
        parsed.protocol = 'https:';
        url = parsed.toString();
      }
    } catch {
      return '';
    }

    if (platform === 'youku' && this.isYoukuUrl(url)) return url;
    if (platform === 'mgtv' && this.isMgtvUrl(url)) return url;
    if (platform === 'iqiyi' && this.isIqiyiUrl(url)) return url;
    if (platform === 'tencent' && this.isTencentUrl(url)) return url;
    if (platform === 'bilibili' && this.isBilibiliUrl(url)) return url;
    return '';
  }

  private stripReferParams(value: unknown): string {
    const raw = this.cleanText(value);
    if (!raw) return '';
    let url: URL;
    try {
      url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    } catch {
      return raw;
    }

    const keep = new Set(['vid', 'id', 'p', 'page']);
    for (const key of [...url.searchParams.keys()]) {
      if (!keep.has(key)) url.searchParams.delete(key);
    }
    return url.toString();
  }

  private normalizeYoukuVideoUrl(url: string): string {
    if (!url.includes('v.youku.com/video')) return url;
    try {
      const parsed = new URL(url);
      const vid = parsed.searchParams.get('vid');
      return vid ? `https://v.youku.com/v_show/id_${vid}.html` : url;
    } catch {
      return url;
    }
  }

  private getCachedOfficialEpisodes(
    key: string,
  ): OfficialEpisodeResolveResult[] | null {
    const cached = this.officialEpisodeListCache.get(key);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      this.officialEpisodeListCache.delete(key);
      return null;
    }
    return cached.episodes;
  }

  private setCachedOfficialEpisodes(
    key: string,
    episodes: OfficialEpisodeResolveResult[],
  ): void {
    this.officialEpisodeListCache.set(key, {
      expiresAt: Date.now() + OFFICIAL_EPISODE_LIST_CACHE_TTL_MS,
      episodes,
    });
  }

  private officialEpisodeListScore(
    episodes: OfficialEpisodeResolveResult[],
    title: string,
    preferredPlatforms = new Set<OfficialPlatform>(),
  ): number {
    const first = episodes[0];
    if (!first) return 0;
    const actualCount = episodes.length;
    const declaredTotal = Math.max(
      actualCount,
      ...episodes.map((item) => item.totalEpisodes ?? 0),
    );
    let score = this.titleMatchScore(first.title, title);
    if (first.platform === 'bilibili') score += 30;
    if (first.platform === 'tencent') score += 20;
    if (first.platform === 'youku') score += first.source === 'youku-page-html' ? 18 : 12;
    if (first.platform === 'mgtv') score += 10;
    if (first.platform === 'iqiyi') score += 10;
    if (first.source === 'bilibili-season-list') score += 120;
    if (preferredPlatforms.has(first.platform)) score += 280;
    if (
      first.platform !== 'bilibili' &&
      preferredPlatforms.has(first.platform) &&
      first.source.startsWith('360-')
    ) {
      score += 60;
    }
    score += Math.min(actualCount, 200);
    if (declaredTotal >= 8 && actualCount <= 2) score -= 260;
    return score;
  }

  private officialCandidateScore(
    candidate: OfficialEpisodeResolveResult,
    title: string,
    episodeNumber: number | null,
    preferredPlatforms = new Set<OfficialPlatform>(),
  ): number {
    let score = this.titleMatchScore(candidate.title, title);
    if (candidate.platform === 'bilibili') score += 220;
    if (candidate.platform === 'tencent') score += 180;
    if (candidate.platform === 'youku') score += 170;
    if (candidate.platform === 'mgtv') score += 150;
    if (candidate.platform === 'iqiyi') score += 150;
    if (candidate.source === 'bilibili-season-list') score += 180;
    if (candidate.source === 'tencent-cover-list') score += 160;
    if (candidate.source === 'tencent-episode-list') score += 140;
    if (candidate.source === 'youku-page-html') score += 150;
    if (candidate.source.startsWith('360-')) score += 70;
    if (candidate.source === 'bilibili-video-search') score += 40;
    if (candidate.url.includes('bilibili.com/bangumi/play/')) score += 120;
    if (candidate.url.includes('v.qq.com/x/cover/')) score += 90;
    if (candidate.url.includes('v.youku.com/v_show/')) score += 90;
    if (candidate.url.includes('mgtv.com/')) score += 70;
    if (candidate.url.includes('iqiyi.com/')) score += 70;
    if (preferredPlatforms.has(candidate.platform)) score += 360;
    if (
      preferredPlatforms.has(candidate.platform) &&
      candidate.source.startsWith('360-')
    ) {
      score += 140;
    }

    if (episodeNumber) {
      const got =
        candidate.episodeNumber ?? this.looseEpisodeNumber(candidate.episode);
      score += got === episodeNumber ? 1000 : -500;
    }

    if (BILI_NOISE_PATTERN.test(`${candidate.title} ${candidate.episode}`)) {
      score -= 300;
    }

    return score;
  }

  private infer360PreferredPlatforms(
    title: string,
    groups: OfficialEpisodeResolveResult[][],
  ): Set<OfficialPlatform> {
    const exactGroups = groups.filter((group) => {
      const first = group[0];
      return (
        first &&
        first.source.startsWith('360-') &&
        this.normalizeCompare(first.title) === this.normalizeCompare(title) &&
        group.length >= 3
      );
    });
    if (!exactGroups.length) return new Set();

    const maxCount = Math.max(...exactGroups.map((group) => group.length));
    return new Set(
      exactGroups
        .filter((group) => group.length === maxCount || group.length >= 8)
        .map((group) => group[0].platform),
    );
  }

  private titleMatchScore(candidateTitle: string, expectedTitle: string): number {
    const candidate = this.normalizeCompare(candidateTitle);
    const expected = this.normalizeCompare(expectedTitle);
    if (!candidate || !expected) return 0;
    if (candidate === expected) return 500;
    const candidateIsSide = OFFICIAL_SIDE_SERIES_PATTERN.test(candidateTitle);
    const expectedIsSide = OFFICIAL_SIDE_SERIES_PATTERN.test(expectedTitle);
    if (candidateIsSide !== expectedIsSide) return -320;
    if (candidate.includes(expected) || expected.includes(candidate)) return 260;
    return -500;
  }

  private isTitleMatch(candidateTitle: string, expectedTitle: string): boolean {
    return this.titleMatchScore(candidateTitle, expectedTitle) > 0;
  }

  private normalizeOfficialEpisodes(
    input: OfficialEpisodeResolveResult[],
    expectedTitle: string,
  ): OfficialEpisodeResolveResult[] {
    const byNumber = new Map<number, OfficialEpisodeResolveResult>();
    const byUrl = new Map<string, OfficialEpisodeResolveResult>();
    let total = 0;

    for (const item of input) {
      if (!item?.url) continue;
      const episodeNumber = item.episodeNumber ?? this.looseEpisodeNumber(item.episode);
      const normalized = { ...item, episodeNumber: episodeNumber || undefined };
      total = Math.max(total, normalized.totalEpisodes ?? 0, episodeNumber || 0);
      if (episodeNumber > 0) {
        const old = byNumber.get(episodeNumber);
        if (
          !old ||
            this.officialCandidateScore(
            normalized,
            expectedTitle,
            episodeNumber,
          ) >
            this.officialCandidateScore(old, expectedTitle, episodeNumber)
        ) {
          byNumber.set(episodeNumber, normalized);
        }
      } else if (!byUrl.has(normalized.url)) {
        byUrl.set(normalized.url, normalized);
      }
    }

    const finalTotal = total || byNumber.size;
    return [
      ...Array.from(byNumber.values()).sort(
        (a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0),
      ),
      ...byUrl.values(),
    ].map((item) => ({
      ...item,
      totalEpisodes: item.totalEpisodes || finalTotal,
    }));
  }

  private collectTencentSearchItems(data: unknown): unknown[] {
    const output: unknown[] = [];
    const normal = this.path(data, 'data', 'normalList', 'itemList');
    if (Array.isArray(normal)) output.push(...normal);
    const areas = this.path(data, 'data', 'areaBoxList');
    if (Array.isArray(areas)) {
      for (const area of areas) {
        const list = this.prop(area, 'itemList');
        if (Array.isArray(list)) output.push(...list);
      }
    }
    return output;
  }

  private collectBilibiliGroup(data: unknown, ...types: string[]): unknown[] {
    const typeSet = new Set(types);
    const output: unknown[] = [];
    const result = this.path(data, 'data', 'result');
    if (!Array.isArray(result)) return output;

    for (const group of result) {
      const type = this.firstTextValue(this.prop(group, 'result_type'));
      if (!typeSet.has(type)) continue;
      const list = this.prop(group, 'data');
      if (Array.isArray(list)) output.push(...list);
    }

    return output;
  }

  private collectAllObjects(node: unknown): Record<string, unknown>[] {
    const output: Record<string, unknown>[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      if (!this.isObject(value)) return;
      output.push(value);
      for (const child of Object.values(value)) visit(child);
    };
    visit(node);
    return output;
  }

  private maxEpisodeNumber(items: unknown[]): number {
    return items.reduce<number>((max, item) => {
      const number = this.getEpisodeNumberFromText(
        this.firstTextValue(this.prop(item, 'title'), this.prop(item, 'titleSuffix')),
      );
      return Math.max(max, number ?? 0);
    }, 0);
  }

  private episodeLabel(number: number): string {
    return number > 0 ? `\u7b2c${number}\u96c6` : '';
  }

  private looseEpisodeNumber(value?: string): number {
    const strict = this.getEpisodeNumberFromText(value);
    if (strict) return strict;
    const match = this.cleanText(value).match(/\d{1,4}/);
    return match ? Number(match[0]) : 0;
  }

  private getEpisodeNumberFromText(value?: string): number | null {
    const raw = this.cleanText(value);
    if (!raw) return null;

    const plain = raw.match(/^\d{1,4}$/);
    if (plain) return Number(plain[0]);

    let number = 0;
    for (const match of raw.matchAll(
      /(?:\u7b2c\s*)?(\d{1,4})\s*(?:\u96c6|\u8bdd|\u671f|\u56de)/g,
    )) {
      number = Number(match[1]);
    }
    if (number > 0) return number;

    for (const match of raw.matchAll(/(?:EP|E|P)\s*(\d{1,4})(?:\b|$)/gi)) {
      number = Number(match[1]);
    }
    if (number > 0) return number;

    const chinese = raw.match(
      /\u7b2c\s*([\u96f6\u3007\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343]+)\s*(?:\u96c6|\u8bdd|\u671f|\u56de)/,
    );
    if (chinese?.[1]) {
      const converted = this.chineseNumberToArabic(chinese[1]);
      if (converted > 0) return converted;
    }

    return null;
  }

  private titleSearchVariants(title: string): string[] {
    const variants = new Map<string, true>();
    const add = (value?: string) => {
      const clean = this.cleanText(value);
      if (clean) variants.set(clean, true);
    };
    const cleanTitle = this.cleanText(title);
    add(cleanTitle);
    const normalizedSeason = this.normalizeSeasonTitle(cleanTitle);
    add(normalizedSeason);
    add(this.addSpaceBeforeSeason(normalizedSeason));
    add(this.addSpaceBeforeSeason(cleanTitle));
    add(this.normalizePartTitle(cleanTitle));
    add(cleanTitle.replace(/\u5e74\u756a/g, '').trim());
    add(cleanTitle.replace(/\u7279\u522b\u7bc7/g, '').trim());
    add(cleanTitle.replace(/\u5b8c\u7ed3\u7bc7/g, '').trim());
    // Catalog providers sometimes append a release year to the canonical title.
    add(cleanTitle.replace(/(?:19|20)\d{2}$/, '').trim());
    const trailing = TRAILING_SEASON_DIGIT_PATTERN.exec(cleanTitle);
    if (trailing) {
      add(`${trailing[1]}\u7b2c${trailing[2]}\u5b63`);
      add(`${trailing[1]} \u7b2c${trailing[2]}\u5b63`);
    }
    return [...variants.keys()];
  }

  private normalizeSeasonTitle(value: string): string {
    return this.cleanText(value).replace(SEASON_CN_PATTERN, (_match, season) => {
      const number = this.chineseNumberToArabic(String(season));
      return number > 0 ? `\u7b2c${number}\u5b63` : String(_match);
    });
  }

  private normalizePartTitle(value: string): string {
    return this.cleanText(value).replace(PART_CN_PATTERN, (_match, part) => {
      const number = this.chineseNumberToArabic(String(part));
      return number > 0 ? `\u7b2c${number}\u90e8` : String(_match);
    });
  }

  private addSpaceBeforeSeason(value: string): string {
    const clean = this.cleanText(value);
    const match = SEASON_DIGIT_PATTERN.exec(clean);
    if (!match || match.index <= 0 || /\s/.test(clean.charAt(match.index - 1))) {
      return clean;
    }
    return `${clean.slice(0, match.index)} ${clean.slice(match.index)}`;
  }

  private chineseNumberToArabic(text: string): number {
    let result = 0;
    let section = 0;
    let number = 0;
    for (const ch of this.cleanText(text)) {
      const digit = new Map<string, number>([
        ['\u96f6', 0],
        ['\u3007', 0],
        ['\u4e00', 1],
        ['\u4e8c', 2],
        ['\u4e24', 2],
        ['\u4e09', 3],
        ['\u56db', 4],
        ['\u4e94', 5],
        ['\u516d', 6],
        ['\u4e03', 7],
        ['\u516b', 8],
        ['\u4e5d', 9],
      ]).get(ch);
      if (typeof digit === 'number') {
        number = digit;
        continue;
      }

      const unit = new Map<string, number>([
        ['\u5341', 10],
        ['\u767e', 100],
        ['\u5343', 1000],
      ]).get(ch);
      if (unit) {
        section += (number || 1) * unit;
        number = 0;
      }
    }
    result += section + number;
    return result;
  }

  private cleanBiliTitle(value: string): string {
    return this.cleanText(value).replace(/<\/?em[^>]*>/gi, '').trim();
  }

  private normalizeCompare(value?: string): string {
    return this.cleanText(value)
      .replace(/[《》【】[\]()（）\s:：·._\-—'"“”]/g, '')
      .toLowerCase();
  }

  private cleanText(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = this.decodeHtml(String(value))
      .replace(/\\u([0-9a-fA-F]{4})/g, (_m, code) =>
        String.fromCharCode(Number.parseInt(String(code), 16)),
      )
      .replace(/\\\//g, '/')
      .replace(/<[^>]*>/g, '');
    return text.replace(/\s+/g, ' ').trim();
  }

  private decodeHtml(value: string): string {
    const named = value
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ');
    return named.replace(/&#(x?[0-9a-fA-F]+);/g, (_m, raw) => {
      const text = String(raw);
      const code = text.startsWith('x') || text.startsWith('X')
        ? Number.parseInt(text.slice(1), 16)
        : Number.parseInt(text, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
  }

  private firstTextValue(...values: unknown[]): string {
    for (const value of values) {
      const text = this.cleanText(value);
      if (text) return text;
    }
    return '';
  }

  private firstHttpUrl(...values: unknown[]): string {
    for (const value of values) {
      const url = this.normalizeHttpUrl(value);
      if (url) return url;
    }
    return '';
  }

  private normalizeHttpUrl(value: unknown): string {
    let raw = this.cleanText(value);
    if (!raw) return '';
    if (raw.startsWith('//')) raw = `https:${raw}`;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      return url.toString();
    } catch {
      return '';
    }
  }

  private prop(value: unknown, key: string): unknown {
    return this.isObject(value) ? value[key] : undefined;
  }

  private path(value: unknown, ...keys: string[]): unknown {
    let current = value;
    for (const key of keys) {
      current = this.prop(current, key);
      if (current === undefined || current === null) return undefined;
    }
    return current;
  }

  private numberValue(value: unknown, fallback = 0): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
  }

  private isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private async resolveTencentEpisodeUrl(
    context: ResolveEpisodeContext,
  ): Promise<string | null> {
    const series = this.matchTencentSeries(context.title);
    if (!series) return null;

    const episodeNumber = this.getEpisodeNumber(context);
    if (!episodeNumber) return series.coverUrl;

    const ids = await this.getTencentVideoIds(series);
    const vid = ids[episodeNumber - 1];
    if (!vid) {
      this.logger.warn(
        `Tencent vid not found for ${series.title} episode ${episodeNumber}`,
      );
      return null;
    }

    return `https://v.qq.com/x/cover/${series.cid}/${vid}.html`;
  }

  private matchTencentSeries(title?: string): TencentSeriesConfig | null {
    const normalized = this.normalizeChineseTitle(title);
    if (!normalized) return null;
    return (
      TENCENT_SERIES.find(
        (series) => this.normalizeChineseTitle(series.title) === normalized,
      ) ?? null
    );
  }

  private normalizeChineseTitle(value?: string): string {
    return (value ?? '')
      .replace(/[\s\u00b7._-]+/g, '')
      .replace(/[\u7b2c\u8bdd\u96c6\u5b63\u90e8\u7bc7\u4e0a\u4e0b\u4e2d]/g, '')
      .trim();
  }

  private getEpisodeNumber(context: ResolveEpisodeContext): number | null {
    const fromName = context.episodeName?.match(/\d+/)?.[0];
    const parsedFromName = fromName ? Number(fromName) : 0;
    if (Number.isInteger(parsedFromName) && parsedFromName > 0) {
      return parsedFromName;
    }

    if (
      typeof context.episodeIndex === 'number' &&
      Number.isInteger(context.episodeIndex) &&
      context.episodeIndex >= 0
    ) {
      return context.episodeIndex + 1;
    }

    return null;
  }

  private async getTencentVideoIds(
    series: TencentSeriesConfig,
  ): Promise<string[]> {
    const cached = this.tencentVideoIdsCache.get(series.cid);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.ids;
    }

    let target;
    try {
      target = await assertSafeUrl(series.coverUrl);
    } catch (err) {
      this.logger.warn(
        `Tencent cover url blocked ${series.cid}: ${(err as Error).message}`,
      );
      return [];
    }

    const timeout = this.config.resolveProxyTimeout;
    let html = '';
    try {
      const upstream = await request(target.url.toString(), {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          referer: 'https://v.qq.com/',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode >= 400) return [];
      html = await upstream.body.text();
    } catch (err) {
      this.logger.warn(
        `Tencent cover fetch failed ${series.cid}: ${(err as Error).message}`,
      );
      return [];
    }

    const ids = this.extractTencentVideoIds(html);
    this.tencentVideoIdsCache.set(series.cid, {
      expiresAt: Date.now() + TENCENT_VIDEO_IDS_CACHE_TTL_MS,
      ids,
    });
    return ids;
  }

  private extractTencentVideoIds(html: string): string[] {
    const m = html.match(/\bvideo_ids\s*:\s*\[([^\]]+)\]/i);
    if (!m) return [];

    const seen = new Set<string>();
    const ids: string[] = [];
    for (const item of m[1].matchAll(/["']([a-z0-9]{8,})["']/gi)) {
      const vid = item[1];
      if (!seen.has(vid)) {
        seen.add(vid);
        ids.push(vid);
      }
    }
    return ids;
  }

  private async extractDirectUrl(pageUrl: string): Promise<string | null> {
    let target;
    try {
      target = await assertSafeUrl(pageUrl);
    } catch {
      return null;
    }

    const timeout = this.config.resolveProxyTimeout;
    let html: string;
    try {
      const upstream = await request(target.url.toString(), {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (upstream.statusCode >= 400) return null;
      html = await upstream.body.text();
    } catch (err) {
      this.logger.warn(
        `提取直链失败 ${target.host}: ${(err as Error).message}`,
      );
      return null;
    }

    // 候选变量名：main / url / video_url / now / vurl 等
    const patterns = [
      /\bvar\s+main\s*=\s*["']([^"']+)["']/i,
      /\bvar\s+(?:video_)?url\s*=\s*["']([^"']+)["']/i,
      /\bvar\s+now\s*=\s*["']([^"']+)["']/i,
      /["']url["']\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i,
    ];

    let raw: string | null = null;
    for (const re of patterns) {
      const m = html.match(re);
      if (m && m[1]) {
        raw = m[1];
        break;
      }
    }
    // 兜底：直接全文找第一个 .m3u8
    if (!raw) {
      const m = html.match(/(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/i);
      if (m) raw = m[1];
    }
    if (!raw) return null;

    // 必须是 m3u8/mp4 才认为是有效直链
    const lowerPath = raw.split('?')[0].toLowerCase();
    if (!lowerPath.endsWith('.m3u8') && !lowerPath.endsWith('.mp4')) {
      return null;
    }

    // 补全为绝对 URL（相对页面地址解析）
    let absolute: string;
    try {
      absolute = new URL(raw, target.url).toString();
    } catch {
      return null;
    }

    // 直链主机也过一遍 SSRF 校验
    try {
      await assertSafeUrl(absolute);
    } catch {
      return null;
    }
    return absolute;
  }

  /** 构造经后端代理的 HLS 播放地址（前端只跟同源后端打交道） */
  private hlsProxyUrl(u: string): string {
    return `/api/resolve/hls?url=${encodeURIComponent(u)}&v=${HLS_PROXY_CACHE_VERSION}`;
  }

  /**
   * HLS 代理：后端带正确请求头去 CDN 取 m3u8/分片，绕过防盗链与浏览器 CORS。
   *  - m3u8：读取文本，把内部的子列表/分片/密钥地址改写为指向本代理的绝对地址后回传
   *  - 分片(.ts 等)：流式透传二进制
   */
  async proxyHls(rawUrl: string, res: Response): Promise<void> {
    const url = rawUrl.trim();
    let target: ValidatedUrl;
    try {
      target = await this.validateHlsTarget(url);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    const timeout = this.config.resolveProxyTimeout;
    const range = this.readHlsRangeHeader(res.req?.headers.range);

    let upstream;
    try {
      const result = await this.requestHlsWithRedirects(target, range, timeout);
      target = result.target;
      upstream = result.upstream;
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      this.logger.warn(`HLS 代理失败 ${target.host}: ${(err as Error).message}`);
      throw new BadRequestException('视频源请求失败或超时');
    }

    const contentType = String(
      upstream.headers['content-type'] ?? '',
    ).toLowerCase();
    const isManifest =
      target.url.pathname.toLowerCase().endsWith('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('application/x-mpegurl');

    res.removeHeader('X-Frame-Options');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, ETag, Last-Modified',
    );
    res.status(upstream.statusCode);

    if (isManifest) {
      try {
        const text = await upstream.body.text();
        const rewritten = this.rewriteManifest(
          this.preferHighQualityVariantOrder(text),
          target.url,
        );
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'public, max-age=10');
        res.send(rewritten);
      } catch (err) {
        this.handleProxyStreamError('HLS 清单读取失败', target.host, res, err);
      }
      return;
    }

    res.setHeader(
      'Content-Type',
      contentType || 'application/octet-stream',
    );
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    this.copyHlsResponseHeader(
      upstream.headers,
      res,
      'content-length',
      'Content-Length',
    );
    this.copyHlsResponseHeader(
      upstream.headers,
      res,
      'content-range',
      'Content-Range',
    );
    this.copyHlsResponseHeader(
      upstream.headers,
      res,
      'accept-ranges',
      'Accept-Ranges',
    );
    this.copyHlsResponseHeader(upstream.headers, res, 'etag', 'ETag');
    this.copyHlsResponseHeader(
      upstream.headers,
      res,
      'last-modified',
      'Last-Modified',
    );
    try {
      for await (const chunk of upstream.body) {
        res.write(chunk);
      }
      res.end();
    } catch (err) {
      this.handleProxyStreamError('HLS 分片读取失败', target.host, res, err);
    }
  }

  private async validateHlsTarget(rawUrl: string): Promise<ValidatedUrl> {
    return assertSafeUrl(rawUrl);
  }

  private async requestHlsWithRedirects(
    initialTarget: ValidatedUrl,
    range: string | undefined,
    timeout: number,
  ): Promise<{
    target: ValidatedUrl;
    upstream: Awaited<ReturnType<typeof request>>;
  }> {
    let target = initialTarget;

    for (let redirects = 0; ; redirects += 1) {
      const origin = `${target.url.protocol}//${target.url.host}`;
      const headers: Record<string, string> = {
        'user-agent': OFFICIAL_USER_AGENT,
        referer: `${origin}/`,
        origin,
        accept: '*/*',
      };
      if (range) headers.range = range;

      const upstream = await this.requestHlsUpstream(
        target.url.toString(),
        headers,
        timeout,
      );
      if (!HLS_REDIRECT_STATUS_CODES.has(upstream.statusCode)) {
        return { target, upstream };
      }

      const locationValue = upstream.headers.location;
      const location = Array.isArray(locationValue)
        ? locationValue[0]
        : locationValue;
      await this.drainHlsResponseBody(upstream.body);

      if (!location) {
        throw new BadRequestException('HLS redirect response is missing Location');
      }
      if (redirects >= HLS_MAX_REDIRECTS) {
        throw new BadRequestException('HLS redirect limit exceeded');
      }

      let nextUrl: string;
      try {
        nextUrl = new URL(location, target.url).toString();
      } catch {
        throw new BadRequestException('Invalid HLS redirect URL');
      }

      try {
        target = await this.validateHlsTarget(nextUrl);
      } catch (err) {
        throw new BadRequestException((err as Error).message);
      }
    }
  }

  private requestHlsUpstream(
    url: string,
    headers: Record<string, string>,
    timeout: number,
  ): ReturnType<typeof request> {
    return request(url, {
      method: 'GET',
      headers,
      headersTimeout: timeout,
      bodyTimeout: timeout,
    });
  }

  private async drainHlsResponseBody(body: AsyncIterable<unknown>): Promise<void> {
    for await (const _chunk of body) {
      // Fully consume redirect responses so Undici can safely reuse the socket.
    }
  }

  private readHlsRangeHeader(value: string | undefined): string | undefined {
    if (!value || value.length > 256) return undefined;
    const range = value.trim();
    return /^bytes=(?:\d+-\d*|-\d+)(?:\s*,\s*(?:\d+-\d*|-\d+))*$/i.test(range)
      ? range
      : undefined;
  }

  private copyHlsResponseHeader(
    headers: Record<string, string | string[] | undefined>,
    res: Response,
    upstreamName: string,
    responseName: string,
  ): void {
    const value = headers[upstreamName];
    if (value != null) res.setHeader(responseName, value);
  }

  /**
   * 通用资源代理：解析页被本站代理后，其内部对原站（如 json.fongmi.cc）的
   * fetch/XHR 会因换了域名而跨域，浏览器报 Failed to fetch。此端点由服务端
   * 中转该请求（带原站 referer，绕过防盗链），并补上 CORS 头回传。
   */
  async proxyAsset(
    rawUrl: string,
    req: ExpressRequest,
    res: Response,
  ): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      req.headers['access-control-request-headers']
        ? String(req.headers['access-control-request-headers'])
        : '*',
    );

    if (method === 'OPTIONS') {
      res.setHeader('Access-Control-Max-Age', '86400');
      res.status(204).end();
      return;
    }

    const url = (rawUrl ?? '').trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new BadRequestException('无效的资源地址');
    }
    let target;
    try {
      target = await assertSafeUrl(url);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    const timeout = this.config.resolveProxyTimeout;
    const origin = `${target.url.protocol}//${target.url.host}`;
    // 透传客户端自定义头（解析站常用自定义头做签名校验），
    // 剔除逐跳/宿主类头，origin/referer 改写为原站。
    const dropHeaders = new Set([
      'host',
      'connection',
      'content-length',
      'cookie',
      'origin',
      'referer',
      'accept-encoding',
      'x-forwarded-for',
      'x-forwarded-proto',
      'x-forwarded-host',
      'x-real-ip',
      'via',
      'upgrade-insecure-requests',
      'sec-fetch-site',
      'sec-fetch-mode',
      'sec-fetch-dest',
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
    ]);
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const k = key.toLowerCase();
      if (dropHeaders.has(k) || value == null) continue;
      headers[k] = Array.isArray(value) ? value.join(', ') : String(value);
    }
    headers['user-agent'] =
      headers['user-agent'] ??
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
    headers.referer = `${origin}/`;
    headers.origin = origin;
    headers.accept = headers.accept ?? '*/*';
    headers['accept-language'] = headers['accept-language'] ?? 'zh-CN,zh;q=0.9';
    if (this.isFongmiHost(target.host)) {
      const route = this.readScopedCookie(req.headers.cookie, FONGMI_ROUTE_COOKIE);
      if (route) headers.cookie = `ROUTEID=${route}`;
    }

    let body: Buffer | undefined;
    if (method === 'POST' || method === 'PUT') {
      const contentType = req.headers['content-type'];
      if (contentType) headers['content-type'] = String(contentType);
      const ct = String(contentType ?? '').toLowerCase();
      // multipart 等未被 body parser 消费的类型，请求流仍可读，直接透传原始字节
      // （fongmi 的 /fongmi 接口就是 multipart/form-data，重编码会破坏 boundary）。
      const parsedBody = (req as unknown as { body?: unknown }).body;
      const streamEnded = (req as unknown as { readableEnded?: boolean }).readableEnded;
      if (!streamEnded && (ct.includes('multipart') || parsedBody == null)) {
        body = await this.readRawRequestBody(req).catch(() => undefined);
      }
      if (!body || body.length === 0) {
        body = this.rawBodyToBuffer(
          (req as unknown as { body?: unknown }).body,
          contentType,
        );
      }
    }

    let upstream;
    try {
      upstream = await request(target.url.toString(), {
        method: method as 'GET' | 'POST' | 'PUT',
        headers,
        body,
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
    } catch (err) {
      this.logger.warn(`资源代理失败 ${target.host}: ${(err as Error).message}`);
      throw new BadRequestException('资源请求失败或超时');
    }

    const contentType = String(
      upstream.headers['content-type'] ?? 'application/octet-stream',
    );
    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.status(upstream.statusCode);

    try {
      for await (const chunk of upstream.body) {
        res.write(chunk);
      }
      res.end();
    } catch (err) {
      this.handleProxyStreamError('资源代理流读取失败', target.host, res, err);
    }
  }

  private readRawRequestBody(req: ExpressRequest): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      if ((req as unknown as { readableEnded?: boolean }).readableEnded) {
        resolve(Buffer.alloc(0));
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  private rawBodyToBuffer(
    body: unknown,
    contentType: string | string[] | undefined,
  ): Buffer | undefined {
    if (body == null) return undefined;
    if (Buffer.isBuffer(body)) return body;
    if (typeof body === 'string') return Buffer.from(body);
    const ct = String(contentType ?? '').toLowerCase();
    if (ct.includes('x-www-form-urlencoded')) {
      return Buffer.from(
        new URLSearchParams(body as Record<string, string>).toString(),
      );
    }
    try {
      return Buffer.from(JSON.stringify(body));
    } catch {
      return undefined;
    }
  }

  async serveHlsJs(res: Response): Promise<void> {
    const candidates = [
      join(process.cwd(), 'node_modules', 'hls.js', 'dist', 'hls.min.js'),
      join(process.cwd(), '..', 'node_modules', 'hls.js', 'dist', 'hls.min.js'),
    ];

    for (const filePath of candidates) {
      try {
        const js = await readFile(filePath);
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.send(js);
        return;
      } catch {
        // Try the next common workspace location.
      }
    }

    throw new BadRequestException('HLS 播放内核不可用');
  }

  private preferHighQualityVariantOrder(text: string): string {
    if (!/#EXT-X-STREAM-INF:/i.test(text)) return text;

    const lines = text.split('\n');
    const prefix: string[] = [];
    const suffix: string[] = [];
    const variants: Array<{ index: number; lines: string[]; score: number }> = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (/^#EXT-X-STREAM-INF:/i.test(line.trim())) {
        const uri = i + 1 < lines.length ? lines[i + 1] : '';
        variants.push({
          index: variants.length,
          lines: [line, uri],
          score: this.variantQualityScore(line),
        });
        i += 2;
        continue;
      }

      if (variants.length === 0) {
        prefix.push(line);
      } else {
        suffix.push(line);
      }
      i += 1;
    }

    if (variants.length < 2) return text;
    variants.sort((a, b) => b.score - a.score || a.index - b.index);
    return [...prefix, ...variants.flatMap((variant) => variant.lines), ...suffix].join('\n');
  }

  private variantQualityScore(streamInfo: string): number {
    const bandwidth = Number(streamInfo.match(/BANDWIDTH=(\d+)/i)?.[1] ?? 0);
    const resolution = streamInfo.match(/RESOLUTION=(\d+)x(\d+)/i);
    const width = Number(resolution?.[1] ?? 0);
    const height = Number(resolution?.[2] ?? 0);

    return height * 1_000_000_000 + width * 1_000_000 + bandwidth;
  }

  /** 改写 m3u8：把内部 URI（子列表/分片/密钥）解析为绝对地址后包成代理地址 */
  private rewriteManifest(text: string, base: URL): string {
    const toProxy = (ref: string): string => {
      let absolute: string;
      try {
        absolute = new URL(ref, base).toString();
      } catch {
        return ref;
      }
      return this.hlsProxyUrl(absolute);
    };

    return text
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;

        // 注释/标签行：仅处理内嵌 URI="..." 的标签（如 EXT-X-KEY、EXT-X-MAP）
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
            return `URI="${toProxy(uri)}"`;
          });
        }

        // URI 行（子列表或分片）
        return toProxy(trimmed);
      })
      .join('\n');
  }

  /**
   * 构造代理目标：用解析源 URL 前缀拼接视频地址。
   * 与 buildPlayerUrl 不同，这里不强制平台域名白名单——
   * 因为分集来自受信内容源，原站主机五花八门；但仍做 SSRF 防护（拦内网/保留 IP）。
   */
  private async buildProxyTarget(
    videoUrl: string,
    sourceId: string,
    preferDefaultA = false,
  ) {
    const url = videoUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new BadRequestException('无效的播放地址');
    }

    const source = await this.selectParseSource(sourceId, preferDefaultA);
    if (!source) {
      throw new BadRequestException('尚无可用解析源');
    }

    const playerUrl = source.urlPrefix + encodeURIComponent(url);
    try {
      // 仅 SSRF 校验解析源主机，不限平台白名单
      return await assertSafeUrl(playerUrl);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

  private async selectParseSource(
    sourceId?: string,
    preferDefaultA = false,
  ) {
    const enabled = await this.sources.listEnabled();
    if (preferDefaultA) {
      return (
        enabled.find(
          (source) =>
            source.name.trim().toLowerCase() === MOBILE_DEFAULT_SOURCE_NAME,
        ) ?? enabled[0] ?? null
      );
    }

    if (sourceId) {
      const requested = await this.sources.findOne(sourceId).catch(() => null);
      if (requested?.enabled) return requested;
    }
    return enabled[0] ?? null;
  }

  /**
   * 服务端代理转发解析播放页。
   *
   * 第三方解析页常设 X-Frame-Options 禁止被 iframe 嵌入；服务端之间无此限制，
   * 故由后端抓取、剥掉该响应头后再喂给前端 iframe。
   * 仍可能因解析页内 JS 检测、防盗链等失败，属固有限制。
   */
  async proxyPlayer(
    videoUrl: string,
    sourceId: string,
    res: Response,
    preferDefaultA = false,
  ): Promise<void> {
    const target = await this.buildProxyTarget(
      videoUrl,
      sourceId,
      preferDefaultA,
    );
    await this.streamProxied(target, res, {
      patchFongmiParsedPlayback: this.isFongmiHost(target.host),
      parserVideoUrl: videoUrl,
    });
  }

  /**
   * 直接代理嵌入任意播放页（采集源自有的 share 页等）。
   * 不经解析源，仅做 SSRF 校验后抓取、剥掉 X-Frame-Options 再回传。
   */
  async proxyEmbed(rawUrl: string, res: Response): Promise<void> {
    const url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new BadRequestException('无效的播放地址');
    }
    let target;
    try {
      target = await assertSafeUrl(url);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    await this.streamProxied(target, res);
  }

  /** 抓取目标页、剥掉嵌入限制头、注入 <base>，再回传给前端 iframe */
  private async streamProxied(
    target: { url: URL; host: string },
    res: Response,
    options: {
      patchFongmiParsedPlayback?: boolean;
      parserVideoUrl?: string;
    } = {},
  ): Promise<void> {
    const timeout = this.config.resolveProxyTimeout;

    let upstream;
    try {
      upstream = await request(target.url.toString(), {
        method: 'GET',
        headers: {
          // 带上常见浏览器头，提升解析源兼容性
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          referer: `${target.url.protocol}//${target.url.host}/`,
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
    } catch (err) {
      this.logger.warn(`代理失败 ${target.host}: ${(err as Error).message}`);
      throw new BadRequestException('目标页请求失败或超时');
    }

    const contentType = String(
      upstream.headers['content-type'] ?? 'text/html; charset=utf-8',
    );

    if (options.patchFongmiParsedPlayback) {
      const route = this.readUpstreamCookie(upstream.headers['set-cookie'], 'ROUTEID');
      if (route) {
        res.append(
          'Set-Cookie',
          `${FONGMI_ROUTE_COOKIE}=${route}; Path=/api/resolve/asset; Max-Age=1800; HttpOnly; SameSite=Lax`,
        );
      }
    }

    // 剥掉禁止嵌入的响应头，允许被本站 iframe 嵌入
    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.status(upstream.statusCode);

    // HTML 注入 <base> 修正相对路径；其余类型原样透传
    if (contentType.includes('text/html')) {
      const body = await upstream.body.text();
      const baseHref = `${target.url.protocol}//${target.url.host}/`;
      let patched = this.injectBase(body, baseHref);
      if (options.patchFongmiParsedPlayback) {
        patched = this.rewriteRootRelativeUrls(patched, baseHref);
        patched = this.injectFongmiParsedPlaybackProxy(
          patched,
          target.host,
          options.parserVideoUrl,
        );
      }
      res.send(patched);
      return;
    }

    // 流式透传二进制/其他内容
    try {
      for await (const chunk of upstream.body) {
        res.write(chunk);
      }
      res.end();
    } catch (err) {
      this.handleProxyStreamError('代理流读取失败', target.host, res, err);
    }
  }

  private handleProxyStreamError(
    label: string,
    host: string,
    res: Response,
    err: unknown,
  ): void {
    this.logger.warn(`${label} ${host}: ${(err as Error).message}`);
    if (res.headersSent) {
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    throw new BadRequestException('视频源读取失败或超时');
  }

  /** 在 <head> 注入 <base>，让解析页内相对资源指向其原始主机 */
  private injectBase(html: string, baseHref: string): string {
    const baseTag = `<base href="${baseHref}">`;
    if (/<head[^>]*>/i.test(html)) {
      return html.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`);
    }
    return `${baseTag}${html}`;
  }

  private rewriteRootRelativeUrls(html: string, baseHref: string): string {
    const root = baseHref.replace(/\/+$/, '');
    return html.replace(
      /\b(src|href)=(["'])\/(?!\/)([^"']*)\2/gi,
      (_match, attr: string, quote: string, path: string) =>
        `${attr}=${quote}${root}/${path}${quote}`,
    );
  }

  private injectFongmiParsedPlaybackProxy(
    html: string,
    parseHost = '',
    parserVideoUrl = '',
  ): string {
    const script = `
<script data-vip-parser-bridge="1">
(function () {
  window.__VIP_PARSE_HOST__ = ${JSON.stringify(parseHost.toLowerCase())};
  window.__VIP_OFFICIAL_VIDEO_URL__ = ${JSON.stringify(parserVideoUrl)};
  window.__VIP_PARSE_INTERFACE_MODE__ = true;
  window.__VIP_PARSED_PLAY_URLS__ = window.__VIP_PARSED_PLAY_URLS__ || [];
  document.documentElement.dataset.vipParserBridge = 'active';
  document.documentElement.dataset.vipParserSource = 'fongmi';
  document.documentElement.dataset.vipParsedCount = '0';

  // The parser reads location.search.url. The Android proxy route uses videoUrl,
  // so restore the parser-facing query before its own player script executes.
  try {
    if (window.__VIP_OFFICIAL_VIDEO_URL__) {
      var parserLocation = new URL(window.location.href);
      parserLocation.searchParams.set('url', window.__VIP_OFFICIAL_VIDEO_URL__);
      window.history.replaceState(window.history.state, document.title, parserLocation.toString());
    }
  } catch (_err) {}

  function isHttpUrl(url) {
    return typeof url === 'string' && /^https?:\\/\\//i.test(url);
  }

  function isAlreadyLocalProxy(url) {
    return /\\/api\\/resolve\\/hls\\?url=/i.test(url);
  }

  function isLikelyPlayableUrl(url) {
    if (!isHttpUrl(url) || isAlreadyLocalProxy(url)) return false;
    try {
      var parsed = new URL(url);
      var path = parsed.pathname.toLowerCase();
      return /\\.(m3u8|mp4|mpd)$/i.test(path) || /\\/m3u8(?:\\/|$)/i.test(path);
    } catch (_err) {
      return false;
    }
  }

  function rememberParsedUrl(url) {
    if (window.__VIP_PARSED_PLAY_URLS__.indexOf(url) === -1) {
      window.__VIP_PARSED_PLAY_URLS__.push(url);
    }
    window.__VIP_LAST_PARSED_PLAY_URL__ = url;
    document.documentElement.dataset.vipParsedCount = String(window.__VIP_PARSED_PLAY_URLS__.length);
    document.documentElement.dataset.vipLastParsedUrl = url;
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'vip-parsed-play-url',
          url: url,
          proxiedUrl: window.location.origin + '/api/resolve/hls?url=' + encodeURIComponent(url) + '&v=${HLS_PROXY_CACHE_VERSION}',
        }, window.location.origin);
      }
    } catch (_err) {}
  }

  function proxyPlayableUrl(url) {
    if (!isLikelyPlayableUrl(url)) return url;
    rememberParsedUrl(url);
    return window.location.origin + '/api/resolve/hls?url=' + encodeURIComponent(url) + '&v=${HLS_PROXY_CACHE_VERSION}';
  }

  // 解析页内部对原站的 fetch/XHR 会跨域；这类请求改走本站资源代理（带 CORS）。
  function isAssetProxyTarget(url) {
    if (!isHttpUrl(url)) return false;
    if (/\\/api\\/resolve\\/(asset|hls|hlsjs)\\b/i.test(url)) return false;
    try {
      var u = new URL(url, window.location.href);
      if (u.origin === window.location.origin) return false;
      var h = (u.host || '').toLowerCase();
      // 统计/公共 CDN 用 <script src> 加载即可，无需 CORS，不代理以减负
      if (/googletagmanager|google-analytics|gstatic|zstatic|doubleclick|t\\.me/.test(h)) {
        return false;
      }
      return true;
    } catch (_err) {
      return false;
    }
  }

  function toAssetProxy(url) {
    try {
      var abs = new URL(url, window.location.href).toString();
      return window.location.origin + '/api/resolve/asset?url=' + encodeURIComponent(abs);
    } catch (_err) {
      return url;
    }
  }

  function transformRequestUrl(url) {
    if (typeof url !== 'string' || !url) return url;
    // Parser implementations often call fetch('/api/...') or XHR('api/...').
    // Those requests inherit this proxied document's origin unless we resolve them
    // against the parser's <base> URL before deciding whether to proxy them.
    var absolute = url;
    try {
      absolute = new URL(url, document.baseURI || window.location.href).toString();
    } catch (_err) {}
    if (isLikelyPlayableUrl(absolute)) return proxyPlayableUrl(absolute);
    if (isAssetProxyTarget(absolute)) return toAssetProxy(absolute);
    return url;
  }

  function installVisualEnhancement() {
    if (document.getElementById('vip-video-enhance-style')) return;

    var style = document.createElement('style');
    style.id = 'vip-video-enhance-style';
    style.textContent = [
      'video {',
      '  image-rendering: auto !important;',
      '  object-fit: contain !important;',
      '  filter: none !important;',
      '  transform: none !important;',
      '  backface-visibility: hidden;',
      '}',
      '.art-video, .art-video video, .artplayer video, .dplayer-video, .dplayer-video video {',
      '  image-rendering: auto !important;',
      '  object-fit: contain !important;',
      '  filter: none !important;',
      '  transform: none !important;',
      '}',
      '.art-video, .dplayer-video {',
      '  background: #000 !important;',
      '}',
      // Keep the platform player fullscreen control. The web-fullscreen mode
      // only expands the parser document and is the incorrect Android action.
      '.art-control-fullscreenWeb { display: none !important; }',
    ].join('\\n');

    (document.head || document.documentElement).appendChild(style);
    document.documentElement.dataset.vipVisualEnhancement = 'native-source-no-filter-v3';
  }

  function applyVideoPlaybackDefaults(video, forceAudible) {
    if (!video) return;
    try {
      video.preload = 'auto';
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.setAttribute('controlsList', 'nodownload noremoteplayback');
      video.disableRemotePlayback = true;
    } catch (_err) {}
    try {
      video.defaultPlaybackRate = 1;
      if (Math.abs(Number(video.playbackRate || 1) - 1) > 0.01) {
        video.playbackRate = 1;
      }
    } catch (_err) {}
    try {
      if ('preservesPitch' in video) video.preservesPitch = true;
      if ('mozPreservesPitch' in video) video.mozPreservesPitch = true;
      if ('webkitPreservesPitch' in video) video.webkitPreservesPitch = true;
    } catch (_err) {}
    if (forceAudible) {
      try {
        video.muted = false;
        video.defaultMuted = false;
        if (!Number.isFinite(video.volume) || video.volume < 0.5) {
          video.volume = 1;
        }
      } catch (_err) {}
    }
    document.documentElement.dataset.vipAudioGuard = forceAudible ? 'audible' : 'ready';
    document.documentElement.dataset.vipVideoNaturalSize = (video.videoWidth || 0) + 'x' + (video.videoHeight || 0);
  }

  function attachVideoPlaybackGuards(video) {
    if (!video || video.__vipPlaybackGuardsAttached) return;
    video.__vipPlaybackGuardsAttached = true;
    applyVideoPlaybackDefaults(video, false);
    video.addEventListener('loadedmetadata', function () {
      applyVideoPlaybackDefaults(video, false);
    });
    video.addEventListener('canplay', function () {
      applyVideoPlaybackDefaults(video, false);
    });
    video.addEventListener('play', function () {
      applyVideoPlaybackDefaults(video, !!window.__VIP_USER_ACTIVATED_AUDIO__);
    });
    video.addEventListener('ratechange', function () {
      applyVideoPlaybackDefaults(video, false);
    });
  }

  function scanVideosForPlaybackGuards() {
    var videos = document.querySelectorAll ? document.querySelectorAll('video') : [];
    for (var i = 0; i < videos.length; i += 1) {
      attachVideoPlaybackGuards(videos[i]);
    }
  }

  function activateAudiblePlayback() {
    window.__VIP_USER_ACTIVATED_AUDIO__ = true;
    var videos = document.querySelectorAll ? document.querySelectorAll('video') : [];
    for (var i = 0; i < videos.length; i += 1) {
      applyVideoPlaybackDefaults(videos[i], true);
    }
  }

  function installAudioAndVideoGuards() {
    if (window.__VIP_AUDIO_VIDEO_GUARDS_INSTALLED__) return;
    window.__VIP_AUDIO_VIDEO_GUARDS_INSTALLED__ = true;
    scanVideosForPlaybackGuards();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scanVideosForPlaybackGuards, { once: true });
    }
    ['pointerdown', 'click', 'keydown', 'touchstart'].forEach(function (eventName) {
      window.addEventListener(eventName, activateAudiblePlayback, {
        capture: true,
        once: true,
        passive: true,
      });
    });
    try {
      new MutationObserver(scanVideosForPlaybackGuards).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    } catch (_err) {
      window.setInterval(scanVideosForPlaybackGuards, 1500);
    }
  }

  function hookFetch() {
    if (typeof window.fetch !== 'function' || window.fetch.__vipParsedPlaybackWrapped) return;
    var originalFetch = window.fetch;
    var wrappedFetch = function (input, init) {
      var url = typeof input === 'string' ? input : input && input.url;
      var proxied = transformRequestUrl(url);
      if (proxied !== url) {
        input = typeof input === 'string' ? proxied : new Request(proxied, input);
      }
      return originalFetch.call(this, input, init);
    };
    wrappedFetch.__vipParsedPlaybackWrapped = true;
    window.fetch = wrappedFetch;
  }

  function hookXhr() {
    var OriginalXhr = window.XMLHttpRequest;
    if (!OriginalXhr || OriginalXhr.__vipParsedPlaybackWrapped) return;
    function WrappedXhr() {
      var xhr = new OriginalXhr();
      var originalOpen = xhr.open;
      xhr.open = function (method, url) {
        arguments[1] = transformRequestUrl(url);
        return originalOpen.apply(xhr, arguments);
      };
      return xhr;
    }
    copyStaticProperties(WrappedXhr, OriginalXhr);
    WrappedXhr.prototype = OriginalXhr.prototype;
    WrappedXhr.__vipParsedPlaybackWrapped = true;
    window.XMLHttpRequest = WrappedXhr;
  }

  function wrapHlsClass(HlsClass) {
    if (!HlsClass || HlsClass.__vipParsedPlaybackWrapped) return HlsClass;
    function getLevelScore(level) {
      if (!level) return -1;
      var height = Number(level.height || 0);
      var width = Number(level.width || 0);
      var bitrate = Number(level.bitrate || level.averageBitrate || 0);
      return height * 1000000000 + width * 1000000 + bitrate;
    }

    function isLevelTemporarilyBad(hls, index) {
      var badLevels = hls && hls.__vipBadLevels;
      if (!badLevels) return false;
      var expiresAt = Number(badLevels[index] || 0);
      if (!expiresAt) return false;
      if (expiresAt <= Date.now()) {
        delete badLevels[index];
        return false;
      }
      return true;
    }

    function getBestLevelIndex(hls, includeTemporarilyBad) {
      var levels = hls && hls.levels;
      if (!levels || !levels.length) return -1;

      var bestIndex = -1;
      for (var i = 0; i < levels.length; i += 1) {
        if (!includeTemporarilyBad && isLevelTemporarilyBad(hls, i)) {
          continue;
        }
        if (bestIndex === -1) {
          bestIndex = i;
          continue;
        }
        if (getLevelScore(levels[i]) > getLevelScore(levels[bestIndex])) {
          bestIndex = i;
        }
      }
      if (bestIndex === -1 && !includeTemporarilyBad) {
        return getBestLevelIndex(hls, true);
      }
      return bestIndex;
    }

    function markLevelTemporarilyBad(hls, index, reason) {
      if (!hls || typeof index !== 'number' || index < 0) return;
      hls.__vipBadLevels = hls.__vipBadLevels || {};
      hls.__vipBadLevels[index] = Date.now() + 12000;
      document.documentElement.dataset.vipQualityFallback = 'temporary';
      document.documentElement.dataset.vipBadLevel = String(index);
      document.documentElement.dataset.vipBadLevelReason = reason || '';
    }

    function publishQualityState(hls, index, reason) {
      var levels = hls && hls.levels;
      var level = levels && levels[index] ? levels[index] : {};
      document.documentElement.dataset.vipQualityMode = 'max-locked';
      document.documentElement.dataset.vipQualityReason = reason || '';
      document.documentElement.dataset.vipPreferredLevel = String(index);
      var selectedLevel = typeof hls.currentLevel === 'number' && hls.currentLevel >= 0
        ? hls.currentLevel
        : index;
      document.documentElement.dataset.vipSelectedLevel = String(selectedLevel);
      document.documentElement.dataset.vipSelectedHeight = String(level.height || '');
      document.documentElement.dataset.vipSelectedWidth = String(level.width || '');
      document.documentElement.dataset.vipSelectedBitrate = String(level.bitrate || level.averageBitrate || '');
      document.documentElement.dataset.vipLevelCount = String((levels && levels.length) || 0);
    }

    function lockBestLevel(hls, reason, forceCurrent) {
      var bestIndex = getBestLevelIndex(hls);
      if (bestIndex < 0) return bestIndex;
      var level = hls.levels && hls.levels[bestIndex] ? hls.levels[bestIndex] : {};
      var bitrate = Number(level.bitrate || level.averageBitrate || 0);

      try {
        hls.capLevelToPlayerSize = false;
        hls.autoLevelCapping = -1;
        hls.firstLevel = bestIndex;
        hls.startLevel = bestIndex;
        hls.nextAutoLevel = bestIndex;
        hls.nextLoadLevel = bestIndex;
        hls.nextLevel = bestIndex;
        hls.loadLevel = bestIndex;
        if (bitrate > 0) {
          hls.bandwidthEstimate = Math.max(80000000, bitrate * 6);
        }
        if (forceCurrent || (hls.currentLevel > -1 && hls.currentLevel !== bestIndex)) {
          hls.currentLevel = bestIndex;
        }
      } catch (_err) {}

      publishQualityState(hls, bestIndex, reason);
      return bestIndex;
    }

    function startQualityGuard(hls) {
      if (!hls || hls.__vipQualityGuardTimer) return;
      hls.__vipQualityGuardTimer = window.setInterval(function () {
        if (hls.destroyed || !hls.levels || !hls.levels.length) {
          window.clearInterval(hls.__vipQualityGuardTimer);
          hls.__vipQualityGuardTimer = null;
          return;
        }
        var bestIndex = getBestLevelIndex(hls);
        var switchedDown = hls.currentLevel > -1 && hls.currentLevel !== bestIndex;
        if (
          switchedDown ||
          hls.loadLevel !== bestIndex ||
          hls.nextLoadLevel !== bestIndex ||
          hls.autoLevelCapping !== -1
        ) {
          lockBestLevel(hls, switchedDown ? 'guard-switch-back' : 'guard-refresh', switchedDown);
        }
      }, 1200);
    }

    function attachQualityEvents(hls, Hls) {
      if (!hls || hls.__vipQualityEventsAttached || typeof hls.on !== 'function') return;
      hls.__vipQualityEventsAttached = true;
      var events = Hls && Hls.Events ? Hls.Events : {};
      var manifestParsed = events.MANIFEST_PARSED || 'hlsManifestParsed';
      var levelsUpdated = events.LEVELS_UPDATED || 'hlsLevelsUpdated';
      var levelSwitching = events.LEVEL_SWITCHING || 'hlsLevelSwitching';
      var levelSwitched = events.LEVEL_SWITCHED || 'hlsLevelSwitched';
      var fpsDropLevelCapping = events.FPS_DROP_LEVEL_CAPPING || 'hlsFpsDropLevelCapping';
      var fragLoadEmergencyAborted = events.FRAG_LOAD_EMERGENCY_ABORTED || 'hlsFragLoadEmergencyAborted';
      var hlsError = events.ERROR || 'hlsError';
      var destroying = events.DESTROYING || 'hlsDestroying';

      hls.on(manifestParsed, function () {
        lockBestLevel(hls, 'manifest-parsed', true);
        startQualityGuard(hls);
        try {
          if (!hls.started && typeof hls.startLoad === 'function') {
            hls.startLoad(-1);
          }
          var media = hls.media;
          if (media && media.autoplay && media.paused && typeof media.play === 'function') {
            var playPromise = media.play();
            if (playPromise && typeof playPromise.catch === 'function') {
              playPromise.catch(function () {});
            }
          }
        } catch (_err) {}
      });
      hls.on(levelsUpdated, function () {
        lockBestLevel(hls, 'levels-updated', false);
      });
      hls.on(levelSwitching, function (_event, data) {
        var bestIndex = getBestLevelIndex(hls);
        if (bestIndex > -1 && data && typeof data.level === 'number' && data.level !== bestIndex) {
          lockBestLevel(hls, 'level-switching-blocked', true);
        }
      });
      hls.on(levelSwitched, function (_event, data) {
        var index = data && typeof data.level === 'number' ? data.level : hls.currentLevel;
        var level = hls.levels && hls.levels[index];
        if (level) {
          publishQualityState(hls, index, 'level-switched');
        }
        if (index !== getBestLevelIndex(hls)) {
          window.setTimeout(function () {
            lockBestLevel(hls, 'level-switched-back', true);
          }, 0);
        }
      });
      hls.on(fpsDropLevelCapping, function () {
        try {
          hls.autoLevelCapping = -1;
        } catch (_err) {}
        lockBestLevel(hls, 'fps-drop-cap-disabled', true);
      });
      hls.on(fragLoadEmergencyAborted, function () {
        window.setTimeout(function () {
          lockBestLevel(hls, 'emergency-abort-retry-high', false);
        }, 1200);
      });
      hls.on(hlsError, function (_event, data) {
        var details = String((data && data.details) || '');
        if (details) {
          document.documentElement.dataset.vipLastHlsWarning = details;
        }
        if (data && data.fatal) return;
        var failedLevel = -1;
        if (data && typeof data.level === 'number') {
          failedLevel = data.level;
        } else if (data && data.frag && typeof data.frag.level === 'number') {
          failedLevel = data.frag.level;
        }
        if (
          hls.levels &&
          hls.levels.length > 1 &&
          failedLevel === getBestLevelIndex(hls, true) &&
          /level|frag|load|timeout/i.test(details)
        ) {
          markLevelTemporarilyBad(hls, failedLevel, details);
        }
        if (/level|frag|fps/i.test(details)) {
          window.setTimeout(function () {
            lockBestLevel(hls, 'recover-' + details, false);
          }, 1500);
        }
      });
      hls.on(destroying, function () {
        if (hls.__vipQualityGuardTimer) {
          window.clearInterval(hls.__vipQualityGuardTimer);
          hls.__vipQualityGuardTimer = null;
        }
      });
    }

    var WrappedHls = function (config) {
      var merged = Object.assign({}, config || {}, {
        autoStartLoad: true,
        capLevelOnFPSDrop: false,
        capLevelToPlayerSize: false,
        ignoreDevicePixelRatio: true,
        startLevel: -1,
        maxAutoLevel: 100,
        testBandwidth: false,
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferLength: Math.max(60, Number((config && config.maxBufferLength) || 0)),
        maxMaxBufferLength: Math.max(240, Number((config && config.maxMaxBufferLength) || 0)),
        maxBufferSize: Math.max(180000000, Number((config && config.maxBufferSize) || 0)),
        maxStarvationDelay: Math.max(10, Number((config && config.maxStarvationDelay) || 0)),
        maxLoadingDelay: Math.max(10, Number((config && config.maxLoadingDelay) || 0)),
        abrBandWidthFactor: 1,
        abrBandWidthUpFactor: 1,
        abrMaxWithRealBitrate: true,
        abrEwmaDefaultEstimate: Math.max(
          80000000,
          Number((config && config.abrEwmaDefaultEstimate) || 0),
        ),
        abrEwmaDefaultEstimateMax: Math.max(
          160000000,
          Number((config && config.abrEwmaDefaultEstimateMax) || 0),
        ),
      });
      var hls = new HlsClass(merged);
      try {
        hls.capLevelToPlayerSize = false;
        hls.autoLevelCapping = -1;
        hls.bandwidthEstimate = Math.max(80000000, Number(merged.abrEwmaDefaultEstimate || 0));
      } catch (_err) {}
      attachQualityEvents(hls, WrappedHls);
      window.__VIP_LAST_HLS__ = hls;
      return hls;
    };

    copyStaticProperties(WrappedHls, HlsClass);
    try {
      Object.setPrototypeOf(WrappedHls, HlsClass);
    } catch (_err) {}
    WrappedHls.prototype = HlsClass.prototype;

    var proto = HlsClass.prototype;
    if (proto && typeof proto.loadSource === 'function') {
      var originalLoadSource = proto.loadSource;
      proto.loadSource = function (url) {
        return originalLoadSource.call(this, proxyPlayableUrl(url));
      };
    }
    WrappedHls.__vipParsedPlaybackWrapped = true;
    return WrappedHls;
  }

  function copyStaticProperties(target, source) {
    Object.getOwnPropertyNames(source).forEach(function (key) {
      if (key === 'length' || key === 'name' || key === 'prototype') return;
      try {
        Object.defineProperty(target, key, Object.getOwnPropertyDescriptor(source, key));
      } catch (_err) {}
    });
  }

  function wrapArtplayerClass(ArtClass) {
    if (!ArtClass || ArtClass.__vipParsedPlaybackWrapped) return ArtClass;
    function WrappedArtplayer(option) {
      if (option && typeof option === 'object' && option.url) {
        option.url = proxyPlayableUrl(option.url);
      }
      return new ArtClass(option);
    }
    copyStaticProperties(WrappedArtplayer, ArtClass);
    try {
      Object.setPrototypeOf(WrappedArtplayer, ArtClass);
    } catch (_err) {}
    WrappedArtplayer.prototype = ArtClass.prototype;
    WrappedArtplayer.__vipParsedPlaybackWrapped = true;
    return WrappedArtplayer;
  }

  function hookGlobals() {
    var hlsValue = wrapHlsClass(window.Hls);
    var artValue = wrapArtplayerClass(window.Artplayer);

    Object.defineProperty(window, 'Hls', {
      configurable: true,
      get: function () {
        return hlsValue;
      },
      set: function (value) {
        hlsValue = wrapHlsClass(value);
      },
    });

    Object.defineProperty(window, 'Artplayer', {
      configurable: true,
      get: function () {
        return artValue;
      },
      set: function (value) {
        artValue = wrapArtplayerClass(value);
      },
    });
  }

  try {
    installVisualEnhancement();
    installAudioAndVideoGuards();
    hookFetch();
    hookXhr();
    hookGlobals();
  } catch (err) {
    try {
      if (window.Hls) wrapHlsClass(window.Hls);
      if (window.Artplayer) window.Artplayer = wrapArtplayerClass(window.Artplayer);
    } catch (_err) {}
    console.warn('parser playback proxy hook failed', err);
  }

  if (!window.Hls && document.readyState === 'loading') {
    document.write('<scr' + 'ipt src="' + window.location.origin + '/api/resolve/hlsjs"></scr' + 'ipt>');
  }
})();
</script>`;

    const playerScriptPattern =
      /<script\b(?=[^>]*\bsrc=["'][^"']*static\/js\/newp\/player\.min\.js[^"']*["'])[^>]*><\/script>/i;

    if (playerScriptPattern.test(html)) {
      return html.replace(playerScriptPattern, `${script}$&`);
    }
    if (/<\/head>/i.test(html)) {
      return html.replace(/<\/head>/i, `${script}</head>`);
    }
    return `${script}${html}`;
  }

  private isFongmiHost(host: string): boolean {
    const normalized = host.toLowerCase();
    return normalized === 'json.fongmi.cc' || normalized.endsWith('.fongmi.cc');
  }

  private readScopedCookie(
    rawCookie: string | string[] | undefined,
    name: string,
  ): string {
    const raw = Array.isArray(rawCookie) ? rawCookie.join(';') : rawCookie ?? '';
    const match = raw.match(
      new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9._-]{1,200})(?:;|$)`),
    );
    return match?.[1] ?? '';
  }

  private readUpstreamCookie(
    rawCookie: string | string[] | undefined,
    name: string,
  ): string {
    const values = Array.isArray(rawCookie)
      ? rawCookie
      : rawCookie
        ? [rawCookie]
        : [];
    for (const value of values) {
      const route = this.readScopedCookie(value, name);
      if (route) return route;
    }
    return '';
  }
}
