import type {
  Episode,
  MacCmsClass,
  MacCmsResponse,
  MacCmsVod,
  MediaCategory,
  MediaDetail,
  MediaItem,
  MediaListResult,
  PlaySource,
} from './catalog.types';

function str(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

function firstImage(value: unknown): string | null {
  const raw = str(value);
  if (!raw) return null;
  return (
    raw
      .split(/[$#,\r\n]+/)
      .map((item) => item.trim())
      .find((item) => /^https?:\/\//i.test(item)) ?? raw
  );
}

/** 去除简介里的 HTML 标签与多余空白 */
function stripHtml(value?: string): string | null {
  if (!value) return null;
  const text = value
    .replace(/<br\s*\/?>(\s*)/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\r/g, '')
    .trim();
  return text.length > 0 ? text : null;
}

function isTencentUrl(value: string): boolean {
  try {
    const host = new URL(value).host.toLowerCase();
    return host === 'v.qq.com' || host.endsWith('.v.qq.com');
  } catch {
    return false;
  }
}

function isTencentSource(source: PlaySource): boolean {
  const from = source.from.trim().toLowerCase();
  return (
    ['qq', 'tx', 'tencent', 'qqvideo', 'vqq'].includes(from) ||
    source.from.includes('腾讯') ||
    source.episodes.some((episode) => isTencentUrl(episode.url))
  );
}

export function normalizeItem(vod: MacCmsVod): MediaItem {
  const cover = firstImage(vod.vod_pic);
  const slide = firstImage(vod.vod_pic_slide);
  const screenshot = firstImage(vod.vod_pic_screenshot);
  const thumb = firstImage(vod.vod_pic_thumb);
  return {
    vodId: String(vod.vod_id),
    name: str(vod.vod_name) ?? '未命名',
    cover,
    heroCover: slide ?? screenshot ?? thumb ?? cover,
    backdrop: screenshot ?? slide,
    horizontalCover: slide ?? screenshot,
    remarks: str(vod.vod_remarks),
    year: str(vod.vod_year),
    area: str(vod.vod_area),
    typeName: str(vod.type_name),
    score: str(vod.vod_score),
  };
}

export function normalizeCategories(list?: MacCmsClass[]): MediaCategory[] {
  if (!Array.isArray(list)) return [];
  return list.map((c) => ({
    typeId: String(c.type_id),
    typeName: String(c.type_name),
    parentId: String(c.type_pid ?? '0'),
  }));
}

/**
 * 解析 MacCMS 的播放地址字段。
 * vod_play_from: 多个播放源用 $$$ 分隔，如 "qq$$$m3u8"
 * vod_play_url:  与 from 一一对应，同样用 $$$ 分隔；
 *                每个源内分集用 # 分隔；每集为 "名称$地址"
 */
export function parsePlaySources(vod: MacCmsVod): PlaySource[] {
  const fromRaw = vod.vod_play_from ?? '';
  const urlRaw = vod.vod_play_url ?? '';
  if (!urlRaw) return [];

  const froms = fromRaw.split('$$$');
  const urlGroups = urlRaw.split('$$$');

  const sources: PlaySource[] = [];

  urlGroups.forEach((group, groupIndex) => {
    const from = froms[groupIndex]?.trim() || `源${groupIndex + 1}`;
    const episodes: Episode[] = [];

    group.split('#').forEach((segment, epIndex) => {
      const trimmed = segment.trim();
      if (!trimmed) return;
      // 名称$地址；个别源只有地址没有名称
      const sepIndex = trimmed.indexOf('$');
      let name: string;
      let url: string;
      if (sepIndex === -1) {
        name = `第${epIndex + 1}集`;
        url = trimmed;
      } else {
        name = trimmed.slice(0, sepIndex).trim() || `第${epIndex + 1}集`;
        url = trimmed.slice(sepIndex + 1).trim();
      }
      if (!url || !/^https?:\/\//i.test(url)) return;
      episodes.push({ index: episodes.length, name, url });
    });

    if (episodes.length > 0) {
      // 标记是否直链源（所有分集都是 m3u8/mp4）
      const isDirect = episodes.every((ep) => {
        const path = ep.url.split('?')[0].toLowerCase();
        return path.endsWith('.m3u8') || path.endsWith('.mp4');
      });
      sources.push({ from, isDirect, episodes });
    }
  });

  // 腾讯官方线路优先，其次才是采集站 CDN 直链；同级保持原始顺序。
  // 这样如果内容源同时给了 qq/v.qq.com 与 lzm3u8，默认解析腾讯链接。
  sources.sort(
    (a, b) =>
      Number(isTencentSource(b)) - Number(isTencentSource(a)) ||
      Number(b.isDirect) - Number(a.isDirect),
  );

  return sources;
}

export function normalizeDetail(vod: MacCmsVod): MediaDetail {
  return {
    ...normalizeItem(vod),
    actor: str(vod.vod_actor),
    director: str(vod.vod_director),
    lang: str(vod.vod_lang),
    content: stripHtml(vod.vod_content),
    playSources: parsePlaySources(vod),
  };
}

function catalogIdentityPart(value: string | null): string {
  return (value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\u00b7:：,，.。!！?？'"“”‘’()（）\[\]【】{}《》_\-]+/g, '');
}

function episodeCountHint(value: string | null): number {
  const text = value ?? '';
  const explicit = text.match(/(?:更新至|全|共|第)\s*(\d{1,4})\s*[集话期回]/);
  if (explicit) return Number(explicit[1]);
  const fallback = text.match(/\d{1,4}/);
  return fallback ? Number(fallback[0]) : 0;
}

function itemIdentity(item: MediaItem): string {
  // Keep remakes and same-name works from different years separate. A stale
  // duplicate from the same catalogue release, however, should not occupy a
  // second search slot ahead of the current episode count.
  return [
    catalogIdentityPart(item.name),
    catalogIdentityPart(item.year),
    catalogIdentityPart(item.typeName),
    catalogIdentityPart(item.area),
  ].join('|');
}

function isRicherDuplicate(candidate: MediaItem, current: MediaItem): boolean {
  const candidateEpisodes = episodeCountHint(candidate.remarks);
  const currentEpisodes = episodeCountHint(current.remarks);
  if (candidateEpisodes !== currentEpisodes) return candidateEpisodes > currentEpisodes;

  const candidateSignals = [candidate.cover, candidate.heroCover, candidate.score].filter(Boolean)
    .length;
  const currentSignals = [current.cover, current.heroCover, current.score].filter(Boolean).length;
  return candidateSignals > currentSignals;
}

/**
 * MacCMS search responses frequently contain a stale copy of the same work
 * beside the current release. Preserve the first result's placement while
 * replacing it with the richer/current item, so a user sees one clear entry.
 */
export function dedupeMediaItems(items: MediaItem[]): MediaItem[] {
  const result: MediaItem[] = [];
  const positions = new Map<string, number>();

  for (const item of items) {
    const identity = itemIdentity(item);
    const position = positions.get(identity);
    if (position === undefined) {
      positions.set(identity, result.length);
      result.push(item);
      continue;
    }
    if (isRicherDuplicate(item, result[position])) {
      result[position] = item;
    }
  }

  return result;
}

export interface MediaListNormalization {
  result: MediaListResult;
  /**
   * A catalogue can retain a no-longer-queryable record beside its current
   * replacement. Keep the obsolete id so callers can make old links resolve
   * to the item that was actually selected for the list.
   */
  aliases: Array<{ fromVodId: string; toVodId: string }>;
}

function hasPlayableEpisodes(vod: MacCmsVod): boolean {
  return parsePlaySources(vod).length > 0;
}

/**
 * Select one item for each title/year/type identity directly from the source
 * records. The old source-aware selection cannot be done after normalizing to
 * MediaItem because playback fields are intentionally not exposed in a list.
 */
export function normalizeListWithAliases(
  res: MacCmsResponse,
): MediaListNormalization {
  const entries = Array.isArray(res.list)
    ? res.list.map((vod) => ({
        vod,
        item: normalizeItem(vod),
        playable: hasPlayableEpisodes(vod),
      }))
    : [];
  const result: typeof entries = [];
  const positions = new Map<string, number>();
  const aliases = new Map<string, string>();

  for (const entry of entries) {
    const identity = itemIdentity(entry.item);
    const position = positions.get(identity);
    if (position === undefined) {
      positions.set(identity, result.length);
      result.push(entry);
      continue;
    }

    const current = result[position];
    const shouldReplace =
      entry.playable !== current.playable
        ? entry.playable
        : isRicherDuplicate(entry.item, current.item);

    if (shouldReplace) {
      for (const [fromVodId, toVodId] of aliases) {
        if (toVodId === current.item.vodId) {
          aliases.set(fromVodId, entry.item.vodId);
        }
      }
      aliases.set(current.item.vodId, entry.item.vodId);
      result[position] = entry;
    } else if (entry.item.vodId !== current.item.vodId) {
      aliases.set(entry.item.vodId, current.item.vodId);
    }
  }

  return {
    result: {
      page: Number(res.page ?? 1) || 1,
      pageCount: Number(res.pagecount ?? 1) || 1,
      total: Number(res.total ?? entries.length) || entries.length,
      list: result.map((entry) => entry.item),
    },
    aliases: [...aliases].map(([fromVodId, toVodId]) => ({
      fromVodId,
      toVodId,
    })),
  };
}

export function normalizeList(res: MacCmsResponse): MediaListResult {
  return normalizeListWithAliases(res).result;
}
