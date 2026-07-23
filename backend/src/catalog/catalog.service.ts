import {
  BadRequestException,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { request } from 'undici';
import { ProvidersService } from '../providers/providers.service';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertSafeUrl } from '../resolve/ssrf-guard';
import {
  normalizeCategories,
  normalizeDetail,
  normalizeListWithAliases,
} from './maccms.normalizer';
import type {
  MacCmsResponse,
  MediaCategory,
  MediaDetail,
  MediaListResult,
  HomeResult,
  HomeBlock,
  MediaItem,
} from './catalog.types';

interface ListQuery {
  providerId?: string;
  typeId?: string;
  keyword?: string;
  page?: number;
}

type CatalogChannel = 'movie' | 'series' | 'variety' | 'animation' | 'documentary';

interface ChannelDefinition {
  title: string;
  rootMatcher?: RegExp;
  categoryMatcher?: RegExp;
  excludeMatcher?: RegExp;
}

const CHANNEL_DEFINITIONS: Record<CatalogChannel, ChannelDefinition> = {
  movie: {
    title: '\u7535\u5f71',
    rootMatcher: /\u7535\u5f71/,
    excludeMatcher: /\u7eaa\u5f55|\u8bb0\u5f55|\u9884\u544a|\u52a8\u753b|\u4f26\u7406/,
  },
  series: { title: '\u5267\u96c6', rootMatcher: /\u8fde\u7eed|\u5267/ },
  variety: { title: '\u7efc\u827a', rootMatcher: /\u7efc\u827a/ },
  animation: { title: '\u52a8\u6f2b', rootMatcher: /\u52a8\u6f2b/ },
  documentary: {
    title: '\u7eaa\u5f55\u7247',
    categoryMatcher: /\u7eaa\u5f55|\u8bb0\u5f55/,
  },
};

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);

  // 响应缓存：列表/分类短时缓存，降低对采集站的压力
  private cache = new Map<string, { data: unknown; expires: number }>();
  // 首页正在后台刷新的 provider 集合，避免重复并发重建
  private readonly homeRefreshing = new Set<string>();
  private static readonly LIST_TTL_MS = 60_000;
  private static readonly DETAIL_TTL_MS = 300_000;
  private static readonly DETAIL_ALIAS_TTL_MS = 24 * 60 * 60_000;
  private static readonly CATEGORY_TTL_MS = 600_000;
  private static readonly CHANNEL_TTL_MS = 10 * 60_000;
  // 首页缓存 10 分钟新鲜；过期后用 SWR 先返回旧数据再后台刷新，避免首屏等待
  private static readonly HOME_TTL_MS = 10 * 60_000;
  private static readonly HOME_WARM_INTERVAL_MS = 8 * 60_000;
  private static readonly HERO_ART_TTL_MS = 24 * 60 * 60_000;
  private static readonly HERO_ART_SOURCE_TIMEOUT_MS = 2_200;
  private static readonly HERO_ART_TOTAL_TIMEOUT_MS = 3_200;
  private static readonly HERO_ART_SOURCES = [
    'https://api.guangsuapi.com/api.php/provide/vod/',
    'https://api.wujinapi.me/api.php/provide/vod/',
    'https://api.apibdzy.com/api.php/provide/vod/',
    'https://cj.ffzyapi.com/api.php/provide/vod/',
    'https://cj.rycjapi.com/api.php/provide/vod/',
  ];
  private readonly detailAliases = new Map<
    string,
    { vodId: string; expires: number }
  >();

  constructor(
    private readonly providers: ProvidersService,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    // 启动即预热默认源首页缓存，并定时刷新，使首屏始终命中缓存（秒开）
    this.warmHome();
    const timer = setInterval(
      () => this.warmHome(),
      CatalogService.HOME_WARM_INTERVAL_MS,
    );
    timer.unref?.();
  }

  private warmHome(): void {
    this.getHome().catch((err) => {
      this.logger.warn(`首页预热失败：${(err as Error).message}`);
    });
  }

  private getCache<T>(key: string): T | null {
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now()) {
      return hit.data as T;
    }
    if (hit) this.cache.delete(key);
    return null;
  }

  /** 读取缓存数据（含已过期），用于 stale-while-revalidate */
  private peekStale<T>(key: string): T | null {
    const hit = this.cache.get(key);
    return hit ? (hit.data as T) : null;
  }

  private hasFreshCache(key: string) {
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now()) return true;
    if (hit) this.cache.delete(key);
    return false;
  }

  private setCache(key: string, data: unknown, ttl: number) {
    // 简单容量上限，防止无限增长
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(key, { data, expires: Date.now() + ttl });
  }

  private async rememberDetailAliases(
    providerId: string,
    aliases: Array<{ fromVodId: string; toVodId: string }>,
  ) {
    await Promise.all(aliases.map(async (alias) => {
      if (alias.fromVodId === alias.toVodId) return;
      const expiresAt = new Date(Date.now() + CatalogService.DETAIL_ALIAS_TTL_MS);
      this.detailAliases.set(`${providerId}:${alias.fromVodId}`, {
        vodId: alias.toVodId,
        expires: expiresAt.getTime(),
      });
      await this.prisma.catalogAlias.upsert({
        where: {
          providerId_staleVodId: {
            providerId,
            staleVodId: alias.fromVodId,
          },
        },
        update: { canonicalVodId: alias.toVodId, expiresAt },
        create: {
          providerId,
          staleVodId: alias.fromVodId,
          canonicalVodId: alias.toVodId,
          expiresAt,
        },
      });
    }));
  }

  private async resolveDetailAlias(
    providerId: string,
    vodId: string,
  ): Promise<string> {
    const key = `${providerId}:${vodId}`;
    const hit = this.detailAliases.get(key);
    if (!hit) {
      const stored = await this.prisma.catalogAlias.findUnique({
        where: { providerId_staleVodId: { providerId, staleVodId: vodId } },
      });
      if (!stored || stored.expiresAt <= new Date()) return vodId;
      this.detailAliases.set(key, {
        vodId: stored.canonicalVodId,
        expires: stored.expiresAt.getTime(),
      });
      return stored.canonicalVodId;
    }
    if (hit.expires <= Date.now()) {
      this.detailAliases.delete(key);
      return vodId;
    }
    return hit.vodId;
  }

  private mediaTitleKey(value: string | null | undefined) {
    return String(value ?? '')
      .replace(/[\uFF08\u0028\u3010\u005B].*?[\uFF09\u0029\u3011\u005D]/g, '')
      .replace(/\s+/g, '')
      .trim();
  }

  private splitImageCandidates(value: unknown): string[] {
    if (value === undefined || value === null) return [];
    return String(value)
      .split(/[$#,\r\n]+/)
      .map((item) => item.trim())
      .filter((item) => /^https?:\/\//i.test(item));
  }

  private scoreArtworkUrl(url: string) {
    const lower = url.toLowerCase();
    let score = 0;
    if (lower.includes('slide') || lower.includes('screenshot')) score += 300;
    if (lower.includes('cover')) score += 50;
    if (lower.endsWith('.webp')) score += 20;
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) score += 10;
    return score;
  }

  private pickBestArtworkFromVod(vod: Record<string, unknown>) {
    const fields = [
      'vod_pic_slide',
      'vod_pic_screenshot',
      'vod_pic_thumb',
      'vod_pic',
    ];
    const candidates = fields.flatMap((field) =>
      this.splitImageCandidates(vod[field]).map((url) => ({
        url,
        field,
        score:
          (field === 'vod_pic_slide'
            ? 500
            : field === 'vod_pic_screenshot'
              ? 400
              : field === 'vod_pic_thumb'
                ? 200
                : 100) + this.scoreArtworkUrl(url),
      })),
    );
    return candidates.sort((a, b) => b.score - a.score)[0] ?? null;
  }

  private async firstNonNull<T>(
    promises: Array<Promise<T | null>>,
    timeoutMs: number,
  ): Promise<T | null> {
    if (promises.length === 0) return null;

    return new Promise((resolve) => {
      let done = false;
      let pending = promises.length;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const finish = (value: T | null) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve(value);
      };

      timer = setTimeout(() => finish(null), timeoutMs);

      for (const promise of promises) {
        promise
          .then((value) => {
            if (value) finish(value);
          })
          .catch(() => undefined)
          .finally(() => {
            pending -= 1;
            if (pending === 0) finish(null);
          });
      }
    });
  }

  private async fetchHeroArtworkForItem(
    item: MediaItem,
  ): Promise<Partial<MediaItem> | null> {
    const title = this.mediaTitleKey(item.name);
    if (!title) return null;
    const cacheKey = `hero-art:${title}`;
    if (this.hasFreshCache(cacheKey)) {
      return this.getCache<Partial<MediaItem> | null>(cacheKey);
    }

    const searches = CatalogService.HERO_ART_SOURCES.map(async (apiUrl) => {
      try {
        const res = await this.fetchApi(apiUrl, {
          ac: 'detail',
          wd: title,
          pg: 1,
        }, CatalogService.HERO_ART_SOURCE_TIMEOUT_MS);
        const matches = (res.list ?? [])
          .map((vod) => {
            const vodTitle = this.mediaTitleKey(vod.vod_name);
            return { vod, vodTitle };
          })
          .filter(({ vodTitle }) => {
            return (
              Boolean(vodTitle) &&
              (vodTitle === title ||
                vodTitle.includes(title) ||
                title.includes(vodTitle))
            );
          })
          .sort(
            (a, b) =>
              Number(b.vodTitle === title) - Number(a.vodTitle === title),
          )
          .map(({ vod }) => {
            return {
              vod,
              art: this.pickBestArtworkFromVod(
                vod as unknown as Record<string, unknown>,
              ),
            };
          })
          .filter((entry) => entry.art);
        const best = matches[0];
        if (!best?.art) return null;
        const isWide =
          best.art.field === 'vod_pic_slide' ||
          best.art.field === 'vod_pic_screenshot';
        return {
          cover: best.art.field === 'vod_pic' ? best.art.url : item.cover,
          heroCover: best.art.url,
          backdrop: isWide ? best.art.url : item.backdrop,
          horizontalCover: isWide ? best.art.url : item.horizontalCover,
        } satisfies Partial<MediaItem>;
      } catch {
        return null;
      }
    });

    const hit = await this.firstNonNull(
      searches,
      CatalogService.HERO_ART_TOTAL_TIMEOUT_MS,
    );
    this.setCache(cacheKey, hit, CatalogService.HERO_ART_TTL_MS);
    return hit;
  }

  private async enrichHeroArtwork(items: MediaItem[]) {
    const enriched = await Promise.all(
      items.map(async (item) => {
        const art = await this.fetchHeroArtworkForItem(item);
        return art ? { ...item, ...art } : item;
      }),
    );
    return enriched;
  }

  /** 解析使用哪个内容源：指定 id 用 id，否则用默认 */
  private async resolveProvider(providerId?: string) {
    if (providerId) {
      return this.providers.getEnabledById(providerId);
    }
    const def = await this.providers.getDefault();
    if (!def) {
      throw new BadRequestException('尚未配置可用的内容源，请联系管理员');
    }
    return def;
  }

  /** 向采集 API 发起请求并解析 JSON（带 SSRF 校验与超时） */
  private async fetchApi(
    apiUrl: string,
    params: Record<string, string | number | undefined>,
    timeoutMs = this.config.resolveProxyTimeout,
  ): Promise<MacCmsResponse> {
    const url = new URL(apiUrl);
    // MacCMS 标准返回 JSON
    url.searchParams.set('ac', String(params.ac ?? 'list'));
    for (const [key, value] of Object.entries(params)) {
      if (key === 'ac' || value === undefined || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    // 采集站主机过 SSRF 校验（不限平台域名）
    try {
      await assertSafeUrl(url.toString());
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    const timeout = timeoutMs;
    let res;
    try {
      res = await request(url.toString(), {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          accept: 'application/json, text/plain, */*',
        },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
    } catch (err) {
      this.logger.warn(`采集请求失败 ${url.host}: ${(err as Error).message}`);
      throw new BadRequestException('内容源请求失败或超时');
    }

    if (res.statusCode >= 400) {
      throw new BadRequestException(`内容源返回错误（${res.statusCode}）`);
    }

    let json: MacCmsResponse;
    try {
      json = (await res.body.json()) as MacCmsResponse;
    } catch {
      throw new BadRequestException('内容源响应不是有效的 JSON');
    }
    return json;
  }

  /** 分类列表（首页导航用） */
  async getCategories(providerId?: string): Promise<{
    providerId: string;
    categories: MediaCategory[];
  }> {
    const provider = await this.resolveProvider(providerId);
    const cacheKey = `cat:${provider.id}`;
    const cached = this.getCache<MediaCategory[]>(cacheKey);
    if (cached) {
      return { providerId: provider.id, categories: cached };
    }

    const res = await this.fetchApi(provider.apiUrl, { ac: 'list' });
    const categories = normalizeCategories(res.class);
    this.setCache(cacheKey, categories, CatalogService.CATEGORY_TTL_MS);
    return { providerId: provider.id, categories };
  }

  /**
   * 首页聚合（仿腾讯视频）：并发拉取分类导航 + 几个主分类各一页，
   * 组成轮播 + 多区块片单。整体短缓存，降低对采集站压力。
   */
  async getHome(providerId?: string): Promise<HomeResult> {
    const provider = await this.resolveProvider(providerId);
    const cacheKey = `home:${provider.id}`;

    // 1) 命中新鲜缓存：直接返回（秒开）
    const fresh = this.getCache<HomeResult>(cacheKey);
    if (fresh) return fresh;

    // 2) 有过期旧数据：先返回旧数据，后台静默刷新（stale-while-revalidate）
    const stale = this.peekStale<HomeResult>(cacheKey);
    if (stale) {
      this.refreshHomeInBackground(provider.id, provider.apiUrl, cacheKey);
      return stale;
    }

    // 3) 无任何缓存（冷启动）：只能同步构建一次
    return this.buildHome(provider.id, provider.apiUrl, cacheKey);
  }

  private refreshHomeInBackground(
    providerId: string,
    apiUrl: string,
    cacheKey: string,
  ): void {
    if (this.homeRefreshing.has(cacheKey)) return;
    this.homeRefreshing.add(cacheKey);
    this.buildHome(providerId, apiUrl, cacheKey)
      .catch((err) =>
        this.logger.warn(`首页后台刷新失败：${(err as Error).message}`),
      )
      .finally(() => this.homeRefreshing.delete(cacheKey));
  }

  private async buildHome(
    providerId: string,
    apiUrl: string,
    cacheKey: string,
  ): Promise<HomeResult> {
    const provider = { id: providerId, apiUrl };

    // 分类导航
    const listRes = await this.fetchApi(provider.apiUrl, { ac: 'list' });
    const categories = normalizeCategories(listRes.class);

    // 采集源的内容通常只挂在「叶子分类」（如国产剧/大陆综艺），
    // 顶级分类（连续剧/电影）往往是空的。所以首页区块优先用叶子分类。
    const leafCats = categories.filter((c) => c.parentId !== '0');
    const pool = leafCats.length > 0 ? leafCats : categories;

    // 按常见名称优先挑选要展示的区块
    const preferOrder = [
      '国产剧',
      '动作片',
      '爱情片',
      '喜剧片',
      '大陆综艺',
      '国产动漫',
      '日韩动漫',
      '科幻片',
      '韩国剧',
      '欧美剧',
    ];
    const picked: MediaCategory[] = [];
    for (const name of preferOrder) {
      const hit = pool.find((c) => c.typeName.includes(name));
      if (hit && !picked.some((p) => p.typeId === hit.typeId)) {
        picked.push(hit);
      }
      if (picked.length >= 6) break;
    }
    // 不足则用池里前几个补齐
    for (const c of pool) {
      if (picked.length >= 6) break;
      if (!picked.some((p) => p.typeId === c.typeId)) picked.push(c);
    }

    // 并发拉取各区块第一页
    const results = await Promise.allSettled(
      picked.map((cat) =>
        this.fetchApi(provider.apiUrl, {
          ac: 'detail',
          t: cat.typeId,
          pg: 1,
        }).then(async (r) => {
          const normalized = normalizeListWithAliases(r);
          await this.rememberDetailAliases(providerId, normalized.aliases);
          return { cat, list: normalized.result.list };
        }),
      ),
    );

    const blocks: HomeBlock[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.list.length > 0) {
        blocks.push({
          typeId: r.value.cat.typeId,
          typeName: r.value.cat.typeName,
          items: r.value.list.slice(0, 18),
        });
      }
    }

    // 轮播：从各区块挑有封面的前若干条
    const banner: typeof blocks[number]['items'] = [];
    const seen = new Set<string>();
    for (const b of blocks) {
      for (const item of b.items) {
        if (item.cover && !seen.has(item.vodId)) {
          banner.push(item);
          seen.add(item.vodId);
        }
        if (banner.length >= 6) break;
      }
      if (banner.length >= 6) break;
    }

    const enrichedBanner = await this.enrichHeroArtwork(banner);

    const result: HomeResult = {
      providerId: provider.id,
      categories,
      banner: enrichedBanner,
      blocks,
    };
    this.setCache(cacheKey, result, CatalogService.HOME_TTL_MS);
    return result;
  }


  /** 影片列表（分类 / 搜索 / 分页） */
  async getList(query: ListQuery): Promise<
    MediaListResult & { providerId: string }
  > {
    const provider = await this.resolveProvider(query.providerId);
    const page = Math.max(1, Math.min(query.page ?? 1, 9999));
    const cacheKey = `list:${provider.id}:${query.typeId ?? ''}:${
      query.keyword ?? ''
    }:${page}`;
    const cached = this.getCache<MediaListResult>(cacheKey);
    if (cached) {
      return { ...cached, providerId: provider.id };
    }

    const res = await this.fetchApi(provider.apiUrl, {
      ac: 'detail', // detail 列表带封面等完整字段
      t: query.typeId,
      wd: query.keyword,
      pg: page,
    });
    const normalized = normalizeListWithAliases(res);
    await this.rememberDetailAliases(provider.id, normalized.aliases);
    const result = normalized.result;
    this.setCache(cacheKey, result, CatalogService.LIST_TTL_MS);
    return { ...result, providerId: provider.id };
  }

  /** 影片详情 + 分集 */
  /** Aggregates the provider's leaf categories for the public top navigation. */
  async getChannel(
    channelValue: string,
    providerId?: string,
  ): Promise<MediaListResult & { providerId: string; channel: CatalogChannel; title: string }> {
    const channel = channelValue as CatalogChannel;
    const definition = CHANNEL_DEFINITIONS[channel];
    if (!definition) {
      throw new BadRequestException('Unsupported content channel');
    }

    const provider = await this.resolveProvider(providerId);
    const cacheKey = `channel:${provider.id}:${channel}`;
    const cached = this.getCache<MediaListResult>(cacheKey);
    if (cached) {
      return { ...cached, providerId: provider.id, channel, title: definition.title };
    }

    const { categories } = await this.getCategories(provider.id);
    const rootIds = definition.rootMatcher
      ? categories
          .filter(
            (category) =>
              category.parentId === '0' && definition.rootMatcher!.test(category.typeName),
          )
          .map((category) => category.typeId)
      : [];
    const candidates = definition.categoryMatcher
      ? categories.filter((category) => definition.categoryMatcher!.test(category.typeName))
      : categories.filter((category) => rootIds.includes(category.parentId));
    const selectedCategories = candidates
      .filter(
        (category) =>
          !definition.excludeMatcher || !definition.excludeMatcher.test(category.typeName),
      )
      .slice(0, 8);

    if (selectedCategories.length === 0) {
      throw new BadRequestException('This content channel is unavailable from the active provider');
    }

    const results = await Promise.allSettled(
      selectedCategories.map((category) =>
        this.fetchApi(provider.apiUrl, {
          ac: 'detail',
          t: category.typeId,
          pg: 1,
        }).then(async (response) => {
          const normalized = normalizeListWithAliases(response);
          await this.rememberDetailAliases(provider.id, normalized.aliases);
          return normalized.result.list;
        }),
      ),
    );
    const categoryLists = results
      .filter(
        (result): result is PromiseFulfilledResult<MediaItem[]> =>
          result.status === 'fulfilled',
      )
      .map((result) => result.value);
    const seenVodIds = new Set<string>();
    const list: MediaItem[] = [];
    for (let itemIndex = 0; list.length < 48; itemIndex += 1) {
      let foundItem = false;
      for (const categoryItems of categoryLists) {
        const item = categoryItems[itemIndex];
        if (!item) continue;
        foundItem = true;
        if (seenVodIds.has(item.vodId)) continue;
        seenVodIds.add(item.vodId);
        list.push(item);
        if (list.length >= 48) break;
      }
      if (!foundItem) break;
    }

    const payload: MediaListResult = {
      page: 1,
      pageCount: 1,
      total: list.length,
      list,
    };
    this.setCache(cacheKey, payload, CatalogService.CHANNEL_TTL_MS);
    return { ...payload, providerId: provider.id, channel, title: definition.title };
  }

  async getDetail(
    vodId: string,
    providerId?: string,
  ): Promise<{ providerId: string; detail: MediaDetail }> {
    const provider = await this.resolveProvider(providerId);
    const resolvedVodId = await this.resolveDetailAlias(provider.id, vodId);
    const cacheKey = `detail:${provider.id}:${resolvedVodId}`;
    const cached = this.getCache<MediaDetail>(cacheKey);
    if (cached) {
      return { providerId: provider.id, detail: cached };
    }

    const res = await this.fetchApi(provider.apiUrl, {
      ac: 'detail',
      ids: resolvedVodId,
    });
    const vod = res.list?.[0];
    if (!vod) {
      throw new BadRequestException('未找到该影片');
    }
    const detail = normalizeDetail(vod);
    this.setCache(cacheKey, detail, CatalogService.DETAIL_TTL_MS);
    return { providerId: provider.id, detail };
  }
}
