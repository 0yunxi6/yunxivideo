import { Injectable } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service';
import { SourcesService } from '../sources/sources.service';
import { PlatformsService } from '../platforms/platforms.service';
import { ResolveService } from '../resolve/resolve.service';
import type { MediaItem } from '../catalog/catalog.types';

/**
 * 移动端内容发现：把网页端的 catalog（MacCMS）数据映射成
 * Android 客户端 Repository 期望的格式（settings / hot-ranks / find-video / episodes 等）。
 */
@Injectable()
export class MobileContentService {
  constructor(
    private readonly catalog: CatalogService,
    private readonly sources: SourcesService,
    private readonly platforms: PlatformsService,
    private readonly resolve: ResolveService,
  ) {}

  /** App 启动配置：解析线路 + 支持平台 */
  async settings() {
    const [parseSources, platforms] = await Promise.all([
      this.sources.listEnabled(),
      this.platforms.listEnabled(),
    ]);
    const defaultParser = parseSources.find(
      (source) => source.name === '\u9ED8\u8BA4A',
    );
    return {
      parserApis: defaultParser
        ? [{ id: defaultParser.id, name: defaultParser.name, url: defaultParser.urlPrefix }]
        : [],
      supportedPlatforms: platforms.map((p) => ({
        name: p.name,
        url: `https://${p.domain}`,
        status: 'ok',
      })),
    };
  }

  /** 把 catalog 影片项映射为 App 的榜单条目 */
  private toRankItem(item: MediaItem, providerId: string, rank: number) {
    return {
      id: `${providerId}:${item.vodId}`,
      title: item.name,
      subtitle: [item.typeName, item.year, item.area]
        .filter(Boolean)
        .join(' · '),
      // url 指向我们的详情页标识（vodId），App 拿 title 去查分集
      url: item.vodId,
      cover: item.cover ?? '',
      category: item.typeName ?? '',
      platform: '',
      heat: item.remarks ?? '',
      rank,
    };
  }

  /** 首页热榜：按分类区块组织（仿腾讯/App 的多分类榜） */
  async hotRanks() {
    try {
      const home = await this.catalog.getHome();
      const categories = home.blocks.map((b) => ({
        key: b.typeId,
        name: b.typeName,
        items: b.items.map((it, i) =>
          this.toRankItem(it, home.providerId, i + 1),
        ),
      }));
      return { ok: true, platform: '', categories, message: '' };
    } catch (err) {
      return {
        ok: false,
        platform: '',
        categories: [],
        message: (err as Error).message,
      };
    }
  }

  /** 重磅热播：取首页第一个区块（或合并若干）做横排 */
  async hotBroadcasts() {
    try {
      const home = await this.catalog.getHome();
      const merged: MediaItem[] = [];
      const seen = new Set<string>();
      for (const block of home.blocks) {
        for (const it of block.items) {
          if (!seen.has(it.vodId)) {
            seen.add(it.vodId);
            merged.push(it);
          }
          if (merged.length >= 24) break;
        }
        if (merged.length >= 24) break;
      }
      return {
        ok: true,
        platform: '',
        title: '重磅热播',
        items: merged.map((it, i) => this.toRankItem(it, home.providerId, i + 1)),
      };
    } catch (err) {
      return { ok: false, platform: '', title: '重磅热播', items: [] };
    }
  }

  /** 视频元信息：App 传 vodId 或链接，回标题/封面/集数 */
  async videoMeta(urlOrVodId: string) {
    const vodId = this.extractVodId(urlOrVodId);
    if (!vodId) return { title: '', episode: '', cover: '' };
    try {
      const { detail } = await this.catalog.getDetail(vodId);
      return {
        title: detail.name,
        episode: detail.remarks ?? '',
        cover: detail.cover ?? '',
      };
    } catch {
      return { title: '', episode: '', cover: '' };
    }
  }

  /** 按关键词找片（搜索）：返回候选列表 */
  async findVideo(keyword: string, requestedPlatform = '') {
    if (!keyword.trim()) {
      return this.emptyFind('请输入搜索关键词');
    }
    try {
      const res = await this.catalog.getList({ keyword: keyword.trim() });
      const platform = this.isOfficialPlatformCode(requestedPlatform)
        ? requestedPlatform.trim().toLowerCase()
        : '';
      const ranked = [...res.list].sort(
        (a, b) => this.catalogMatchScore(b, keyword) - this.catalogMatchScore(a, keyword),
      );
      const candidates = ranked.map((it) => ({
        url: it.vodId,
        title: it.name,
        episode: it.remarks ?? '',
        cover: it.cover ?? '',
        source: res.providerId,
        platform,
        score: 0,
      }));
      const first = ranked[0];
      return {
        ok: candidates.length > 0,
        platform,
        title: first?.name ?? '',
        url: first?.vodId ?? '',
        episode: first?.remarks ?? '',
        cover: first?.cover ?? '',
        candidates,
        message: candidates.length === 0 ? '没有找到相关内容' : '',
      };
    } catch (err) {
      return this.emptyFind((err as Error).message);
    }
  }

  /** 取某剧的分集列表（App 传 title，可能也传 vodId 形式的 platform 参数） */
  async episodes(platform: string, title: string) {
    // platform 字段在 App 里可能就是 vodId（我们 url 用的是 vodId）
    let vodId = this.extractVodId(platform) || this.extractVodId(title);
    // 否则用 title 搜一把取第一个
    if (!vodId && title.trim()) {
      const found = await this.catalog
        .getList({ keyword: title.trim() })
        .catch(() => null);
      vodId = found ? this.pickBestCatalogItem(found.list, title)?.vodId ?? '' : '';
    }
    if (!vodId) {
      return { ok: false, platform, title, total: 0, episodes: [], message: '未找到该影片' };
    }
    try {
      const { detail } = await this.catalog.getDetail(vodId);
      const source = detail.playSources[0];
      const officialEpisodes = await this.resolve
        .listOfficialEpisodes(detail.name, {
          sourceFrom: this.isOfficialPlatformCode(platform)
            ? platform
            : source?.from,
        })
        .catch(() => []);
      const playableEpisodes = officialEpisodes.map((ep, index) => ({
        url: ep.url,
        title: ep.title || detail.name,
        episode: ep.episode || `第${ep.episodeNumber ?? index + 1}集`,
        cover: ep.cover || detail.cover || '',
        source: ep.source,
        kind: 'web',
        episodeNumber: ep.episodeNumber ?? index + 1,
        totalEpisodes: ep.totalEpisodes ?? officialEpisodes.length,
      }));
      const complete = playableEpisodes.length > 0;
      return {
        ok: complete,
        platform: officialEpisodes[0]?.platform ?? platform,
        title: detail.name,
        total: playableEpisodes.length,
        episodes: complete ? playableEpisodes : [],
        message: complete
          ? ''
          : '未匹配到官方播放页面',
      };
    } catch (err) {
      return { ok: false, platform, title, total: 0, episodes: [], message: (err as Error).message };
    }
  }

  /** 找某集的播放地址：App 传 platform(=vodId) + episode 标签 */
  async findVideoUrl(platform: string, title: string, episode: string) {
    const result = await this.episodes(platform, title);
    const wanted = this.extractEpisodeNumber(episode);
    const normalizedEpisode = this.normalizeEpisodeLabel(episode);
    const match =
      result.episodes.find(
        (e) =>
          e.episode === episode ||
          this.normalizeEpisodeLabel(e.episode) === normalizedEpisode ||
          (wanted > 0 && e.episodeNumber === wanted),
      );
    if (!match) {
      return this.emptyFind('未找到该集播放地址');
    }
    return {
      ok: true,
      platform,
      title: result.title,
      url: match.url,
      episode: match.episode,
      cover: match.cover,
      candidates: result.episodes.map((e) => ({
        url: e.url,
        title: e.title,
        episode: e.episode,
        cover: e.cover,
        source: e.source,
        score: 0,
      })),
      message: '',
    };
  }

  private normalizeEpisodeLabel(value: string): string {
    return (value ?? '').replace(/\s+/g, '').toLowerCase();
  }

  private pickBestCatalogItem<T extends { name: string; remarks?: string | null }>(
    items: T[],
    title: string,
  ): T | undefined {
    return [...items].sort(
      (a, b) => this.catalogMatchScore(b, title) - this.catalogMatchScore(a, title),
    )[0];
  }

  private catalogMatchScore(
    item: { name: string; remarks?: string | null },
    expectedTitle: string,
  ): number {
    const expected = this.catalogTitleKey(expectedTitle);
    const actual = this.catalogTitleKey(item.name);
    if (!expected || !actual) return -10_000;

    let score = actual === expected ? 2_000 : actual.startsWith(expected) ? 1_500 : 0;
    if (/电影解说|预告|花絮|短剧|速看版/i.test(item.name)) score -= 5_000;
    const episode = this.extractEpisodeNumber(item.remarks ?? '');
    score += Math.min(episode, 1_000);
    return score;
  }

  private catalogTitleKey(value: string): string {
    return (value ?? '')
      .replace(/[\s·:：_\-—]+/g, '')
      .replace(/(?:19|20)\d{2}$/g, '')
      .toLowerCase();
  }

  private isOfficialPlatformCode(value: string): boolean {
    return ['tencent', 'bilibili', 'youku', 'mgtv', 'iqiyi'].includes(
      (value ?? '').trim().toLowerCase(),
    );
  }

  private extractEpisodeNumber(value: string): number {
    const match = (value ?? '').match(/\d{1,4}/);
    return match ? Number(match[0]) : 0;
  }

  private emptyFind(message: string) {
    return {
      ok: false,
      platform: '',
      title: '',
      url: '',
      episode: '',
      cover: '',
      candidates: [],
      message,
    };
  }

  /** 从 "providerId:vodId" / 纯 vodId / 详情链接中抠出 vodId */
  private extractVodId(value: string): string {
    if (!value) return '';
    const v = value.trim();
    if (v.includes(':')) {
      const parts = v.split(':');
      const last = parts[parts.length - 1];
      if (/^\d+$/.test(last)) return last;
    }
    if (/^\d+$/.test(v)) return v;
    const m = v.match(/(?:detail|vod|id)[/=](\d+)/i);
    if (m) return m[1];
    return '';
  }
}
