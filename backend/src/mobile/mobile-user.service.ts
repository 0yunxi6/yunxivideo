import { Injectable } from '@nestjs/common';
import { Favorite, MobileFavorite, MobileHistory, PlayHistory } from '@prisma/client';
import { CatalogService } from '../catalog/catalog.service';
import { PrismaService } from '../prisma/prisma.service';

export interface PlaybackInput {
  sourceUrl: string;
  title?: string;
  seriesTitle?: string;
  episode?: string;
  platform?: string;
  platformLabel?: string;
  cover?: string;
  apiUrl?: string;
  apiName?: string;
  quality?: string;
  positionSeconds?: number;
  durationSeconds?: number;
}

export interface FavoriteInput {
  sourceUrl: string;
  title?: string;
  seriesTitle?: string;
  episode?: string;
  cover?: string;
  platform?: string;
  platformLabel?: string;
  note?: string;
}

/**
 * 移动端用户数据：历史 / 收藏，按 sourceUrl 标识（App 模型）。
 */
@Injectable()
export class MobileUserService {
  private static readonly MAX_HISTORY = 300;

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog?: CatalogService,
  ) {}

  private catalogSourceUrl(providerId: string, vodId: string) {
    return providerId ? `${providerId}:${vodId}` : vodId;
  }

  private parseCatalogSourceUrl(sourceUrl: string) {
    const value = (sourceUrl ?? '').trim();
    if (!value) return null;

    const catalogRef = value.match(/^([^:]+):(\d+)$/);
    if (catalogRef) {
      return { providerId: catalogRef[1], vodId: catalogRef[2] };
    }

    if (/^\d+$/.test(value)) {
      return { providerId: '', vodId: value };
    }

    const detailRef = value.match(/(?:detail|vod|id)[/=](\d+)/i);
    if (detailRef) {
      return { providerId: '', vodId: detailRef[1] };
    }

    return null;
  }

  private catalogRef(providerId: string, vodId: string) {
    return this.catalogSourceUrl(providerId, vodId);
  }

  private catalogTitleKey(value: string) {
    return (value ?? '')
      .normalize('NFKC')
      .replace(/[\s·:：,，.。!！?？'"“”‘’()（）\[\]【】{}《》_\-]+/g, '')
      .replace(/(?:19|20)\d{2}$/g, '')
      .toLowerCase();
  }

  private async resolveCatalogSource(
    sourceUrl: string,
    title?: string,
    seriesTitle?: string,
  ): Promise<{ providerId: string; vodId: string } | null> {
    const direct = this.parseCatalogSourceUrl(sourceUrl);
    if (direct) return direct;
    if (!this.catalog) return null;

    const expected = this.catalogTitleKey(seriesTitle || title || '');
    if (!expected) return null;
    try {
      const result = await this.catalog.getList({ keyword: seriesTitle || title || '' });
      const match = result.list
        .map((item) => {
          const actual = this.catalogTitleKey(item.name);
          const score =
            actual === expected ? 10_000 : actual.startsWith(expected) ? 9_000 :
              actual.includes(expected) ? 8_000 : -10_000;
          return { item, score };
        })
        .filter(({ item, score }) =>
          score > 0 && !/(?:解说|预告|花絮|短剧|速看)/i.test(item.name),
        )
        .sort((a, b) => b.score - a.score)[0];
      return match ? { providerId: result.providerId, vodId: match.item.vodId } : null;
    } catch {
      return null;
    }
  }

  private uniqueByIdentity<T extends { sourceUrl: string; catalogRef?: string }>(items: T[]) {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = (item.catalogRef || item.sourceUrl).trim();
      if (!key) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private catalogIdentity(sourceUrl: string, catalogRef?: string | null) {
    return this.parseCatalogSourceUrl(catalogRef || sourceUrl);
  }

  private mobileIdentityWhere(sourceUrl: string, catalogKey: string) {
    return catalogKey
      ? { OR: [{ sourceUrl }, { catalogRef: catalogKey }] }
      : { sourceUrl };
  }

  // ───── 历史 ─────
  private historyToDto(h: MobileHistory) {
    const progress =
      h.durationSeconds > 0
        ? Math.min(100, Math.round((h.positionSeconds / h.durationSeconds) * 100))
        : 0;
    return {
      id: h.id,
      title: h.title,
      seriesTitle: h.seriesTitle,
      episode: h.episode,
      sourceUrl: h.sourceUrl,
      catalogRef: h.catalogRef,
      platform: h.platform,
      platformLabel: h.platformLabel,
      cover: h.cover,
      playCount: h.playCount,
      time: h.updatedAt.getTime(),
      positionSeconds: h.positionSeconds,
      durationSeconds: h.durationSeconds,
      progressPercent: progress,
      apiUrl: h.apiUrl,
      apiName: h.apiName,
      quality: h.quality,
    };
  }

  private webHistoryToDto(h: PlayHistory) {
    const progress =
      h.durationSec > 0 ? Math.min(100, Math.round((h.positionSec / h.durationSec) * 100)) : 0;
    const episode =
      h.episodeName?.trim() || (h.episodeIndex >= 0 ? `第${h.episodeIndex + 1}集` : '');
    return {
      id: `web:${h.id}`,
      title: h.title,
      seriesTitle: h.title,
      episode,
      sourceUrl: this.catalogSourceUrl(h.providerId, h.vodId),
      catalogRef: this.catalogSourceUrl(h.providerId, h.vodId),
      platform: h.providerId,
      platformLabel: h.providerId,
      cover: h.cover ?? '',
      playCount: 1,
      time: h.playedAt.getTime(),
      positionSeconds: h.positionSec,
      durationSeconds: h.durationSec,
      progressPercent: progress,
      apiUrl: '',
      apiName: '',
      quality: 'auto',
    };
  }

  async listHistory(userId: string) {
    const [mobileRows, webRows] = await Promise.all([
      this.prisma.mobileHistory.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 200,
      }),
      this.prisma.playHistory.findMany({
        where: { userId },
        orderBy: { playedAt: 'desc' },
        take: 200,
      }),
    ]);
    const mobileHistory = mobileRows.map((r) => this.historyToDto(r));
    const linkedCatalogRefs = new Set(
      mobileHistory.map((item) => item.catalogRef).filter(Boolean),
    );
    const history = this.uniqueByIdentity([
      ...mobileHistory,
      ...webRows
        .map((r) => this.webHistoryToDto(r))
        .filter((item) => !linkedCatalogRefs.has(item.catalogRef)),
    ].sort((a, b) => b.time - a.time)).slice(0, 200);
    return { history };
  }

  async savePlayback(userId: string, input: PlaybackInput) {
    if (!input.sourceUrl) return;
    const existing = await this.prisma.mobileHistory.findUnique({
      where: { userId_sourceUrl: { userId, sourceUrl: input.sourceUrl } },
    });
    const resolvedCatalog = await this.resolveCatalogSource(
      input.sourceUrl,
      input.title ?? existing?.title,
      input.seriesTitle ?? existing?.seriesTitle,
    );
    const catalogKey = resolvedCatalog
      ? this.catalogRef(resolvedCatalog.providerId, resolvedCatalog.vodId)
      : existing?.catalogRef ?? '';
    const catalogRef = this.parseCatalogSourceUrl(catalogKey);
    await this.prisma.mobileHistory.upsert({
      where: { userId_sourceUrl: { userId, sourceUrl: input.sourceUrl } },
      update: {
        title: input.title ?? existing?.title ?? '',
        seriesTitle: input.seriesTitle ?? existing?.seriesTitle ?? '',
        episode: input.episode ?? existing?.episode ?? '',
        catalogRef: catalogKey,
        platform: input.platform ?? existing?.platform ?? '',
        platformLabel: input.platformLabel ?? existing?.platformLabel ?? '',
        cover: input.cover ?? existing?.cover ?? '',
        apiUrl: input.apiUrl ?? existing?.apiUrl ?? '',
        apiName: input.apiName ?? existing?.apiName ?? '',
        quality: input.quality ?? existing?.quality ?? 'auto',
        positionSeconds: input.positionSeconds ?? existing?.positionSeconds ?? 0,
        durationSeconds: input.durationSeconds ?? existing?.durationSeconds ?? 0,
        playCount: (existing?.playCount ?? 0) + 1,
      },
      create: {
        userId,
        sourceUrl: input.sourceUrl,
        catalogRef: catalogKey,
        title: input.title ?? '',
        seriesTitle: input.seriesTitle ?? '',
        episode: input.episode ?? '',
        platform: input.platform ?? '',
        platformLabel: input.platformLabel ?? '',
        cover: input.cover ?? '',
        apiUrl: input.apiUrl ?? '',
        apiName: input.apiName ?? '',
        quality: input.quality ?? 'auto',
        positionSeconds: input.positionSeconds ?? 0,
        durationSeconds: input.durationSeconds ?? 0,
        playCount: 1,
      },
    });
    if (catalogRef) {
      await this.prisma.playHistory.upsert({
        where: {
          userId_providerId_vodId: {
            userId,
            providerId: catalogRef.providerId,
            vodId: catalogRef.vodId,
          },
        },
        update: {
          title: input.seriesTitle || input.title || '',
          cover: input.cover || null,
          episodeName: input.episode || null,
          positionSec: input.positionSeconds ?? 0,
          durationSec: input.durationSeconds ?? 0,
          playedAt: new Date(),
        },
        create: {
          userId,
          providerId: catalogRef.providerId,
          vodId: catalogRef.vodId,
          title: input.seriesTitle || input.title || '',
          cover: input.cover || null,
          episodeName: input.episode || null,
          positionSec: input.positionSeconds ?? 0,
          durationSec: input.durationSeconds ?? 0,
        },
      });
    }
    void this.trimHistory(userId);
  }

  async saveProgress(
    userId: string,
    sourceUrl: string,
    positionSeconds: number,
    durationSeconds: number,
  ) {
    if (!sourceUrl) return;
    await this.prisma.mobileHistory.updateMany({
      where: { userId, sourceUrl },
      data: { positionSeconds, durationSeconds },
    });
    const existing = await this.prisma.mobileHistory.findUnique({
      where: { userId_sourceUrl: { userId, sourceUrl } },
      select: { catalogRef: true },
    });
    const catalogRef = this.catalogIdentity(sourceUrl, existing?.catalogRef);
    if (catalogRef) {
      await this.prisma.playHistory.updateMany({
        where: { userId, providerId: catalogRef.providerId, vodId: catalogRef.vodId },
        data: { positionSec: positionSeconds, durationSec: durationSeconds },
      });
    }
  }

  async clearHistory(userId: string) {
    await this.prisma.$transaction([
      this.prisma.mobileHistory.deleteMany({ where: { userId } }),
      this.prisma.playHistory.deleteMany({ where: { userId } }),
    ]);
  }

  async removeHistory(userId: string, sourceUrl: string) {
    const existing = await this.prisma.mobileHistory.findUnique({
      where: { userId_sourceUrl: { userId, sourceUrl } },
      select: { catalogRef: true },
    });
    const catalogRef = this.catalogIdentity(sourceUrl, existing?.catalogRef);
    const catalogKey = catalogRef
      ? this.catalogRef(catalogRef.providerId, catalogRef.vodId)
      : '';
    await this.prisma.$transaction([
      this.prisma.mobileHistory.deleteMany({
        where: { userId, ...this.mobileIdentityWhere(sourceUrl, catalogKey) },
      }),
      ...(catalogRef
        ? [
            this.prisma.playHistory.deleteMany({
              where: { userId, providerId: catalogRef.providerId, vodId: catalogRef.vodId },
            }),
          ]
        : []),
    ]);
  }

  private async trimHistory(userId: string) {
    const count = await this.prisma.mobileHistory.count({ where: { userId } });
    if (count <= MobileUserService.MAX_HISTORY) return;
    const overflow = await this.prisma.mobileHistory.findMany({
      where: { userId },
      orderBy: { updatedAt: 'asc' },
      take: count - MobileUserService.MAX_HISTORY,
      select: { id: true },
    });
    await this.prisma.mobileHistory.deleteMany({
      where: { id: { in: overflow.map((o) => o.id) } },
    });
  }

  // ───── 收藏 ─────
  private favoriteToDto(f: MobileFavorite) {
    return {
      id: f.id,
      sourceUrl: f.sourceUrl,
      catalogRef: f.catalogRef,
      title: f.title,
      seriesTitle: f.seriesTitle,
      episode: f.episode,
      cover: f.cover,
      platform: f.platform,
      platformLabel: f.platformLabel,
      note: f.note,
      createdAt: f.createdAt.getTime(),
    };
  }

  private webFavoriteToDto(f: Favorite) {
    return {
      id: `web:${f.id}`,
      sourceUrl: this.catalogSourceUrl(f.providerId, f.vodId),
      catalogRef: this.catalogSourceUrl(f.providerId, f.vodId),
      title: f.title,
      seriesTitle: f.title,
      episode: f.remarks ?? '',
      cover: f.cover ?? '',
      platform: f.providerId,
      platformLabel: f.providerId,
      note: f.remarks ?? '',
      createdAt: f.createdAt.getTime(),
    };
  }

  async listFavorites(userId: string) {
    const [mobileRows, webRows] = await Promise.all([
      this.prisma.mobileFavorite.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.favorite.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const mobileFavorites = mobileRows.map((r) => this.favoriteToDto(r));
    const linkedCatalogRefs = new Set(
      mobileFavorites.map((item) => item.catalogRef).filter(Boolean),
    );
    const favorites = this.uniqueByIdentity([
      ...mobileFavorites,
      ...webRows
        .map((r) => this.webFavoriteToDto(r))
        .filter((item) => !linkedCatalogRefs.has(item.catalogRef)),
    ].sort((a, b) => b.createdAt - a.createdAt));
    return { favorites };
  }

  async isFavorited(userId: string, sourceUrl: string) {
    const catalogRef = this.parseCatalogSourceUrl(sourceUrl);
    const [mobileRow, webRow] = await Promise.all([
      this.prisma.mobileFavorite.findFirst({
        where: {
          userId,
          ...(catalogRef
            ? {
                OR: [
                  { sourceUrl },
                  { catalogRef: this.catalogRef(catalogRef.providerId, catalogRef.vodId) },
                ],
              }
            : { sourceUrl }),
        },
      }),
      catalogRef
        ? this.prisma.favorite.findUnique({
            where: {
              userId_providerId_vodId: {
                userId,
                providerId: catalogRef.providerId,
                vodId: catalogRef.vodId,
              },
            },
          })
        : Promise.resolve(null),
    ]);
    return { favorited: !!mobileRow || !!webRow };
  }

  async addFavorite(userId: string, input: FavoriteInput) {
    if (!input.sourceUrl) return;
    const existing = await this.prisma.mobileFavorite.findUnique({
      where: { userId_sourceUrl: { userId, sourceUrl: input.sourceUrl } },
    });
    const resolvedCatalog = await this.resolveCatalogSource(
      input.sourceUrl,
      input.title ?? existing?.title,
      input.seriesTitle ?? existing?.seriesTitle,
    );
    const catalogKey = resolvedCatalog
      ? this.catalogRef(resolvedCatalog.providerId, resolvedCatalog.vodId)
      : existing?.catalogRef ?? '';
    await this.prisma.mobileFavorite.upsert({
      where: { userId_sourceUrl: { userId, sourceUrl: input.sourceUrl } },
      update: {
        title: input.title ?? '',
        seriesTitle: input.seriesTitle ?? '',
        episode: input.episode ?? '',
        catalogRef: catalogKey,
        cover: input.cover ?? '',
        platform: input.platform ?? '',
        platformLabel: input.platformLabel ?? '',
        note: input.note ?? '',
      },
      create: {
        userId,
        sourceUrl: input.sourceUrl,
        catalogRef: catalogKey,
        title: input.title ?? '',
        seriesTitle: input.seriesTitle ?? '',
        episode: input.episode ?? '',
        cover: input.cover ?? '',
        platform: input.platform ?? '',
        platformLabel: input.platformLabel ?? '',
        note: input.note ?? '',
      },
    });
    const catalogRef = this.catalogIdentity(input.sourceUrl, catalogKey);
    if (catalogRef) {
      await this.prisma.favorite.upsert({
        where: {
          userId_providerId_vodId: {
            userId,
            providerId: catalogRef.providerId,
            vodId: catalogRef.vodId,
          },
        },
        update: {
          title: input.seriesTitle || input.title || '',
          cover: input.cover || null,
          remarks: input.note || input.episode || null,
        },
        create: {
          userId,
          providerId: catalogRef.providerId,
          vodId: catalogRef.vodId,
          title: input.seriesTitle || input.title || '',
          cover: input.cover || null,
          remarks: input.note || input.episode || null,
        },
      });
    }
  }

  async removeFavorite(userId: string, sourceUrl: string) {
    const existing = await this.prisma.mobileFavorite.findUnique({
      where: { userId_sourceUrl: { userId, sourceUrl } },
      select: { catalogRef: true },
    });
    const catalogRef = this.catalogIdentity(sourceUrl, existing?.catalogRef);
    const catalogKey = catalogRef
      ? this.catalogRef(catalogRef.providerId, catalogRef.vodId)
      : '';
    await this.prisma.$transaction([
      this.prisma.mobileFavorite.deleteMany({
        where: { userId, ...this.mobileIdentityWhere(sourceUrl, catalogKey) },
      }),
      ...(catalogRef
        ? [
            this.prisma.favorite.deleteMany({
              where: { userId, providerId: catalogRef.providerId, vodId: catalogRef.vodId },
            }),
          ]
        : []),
    ]);
  }

  async clearFavorites(userId: string) {
    await this.prisma.$transaction([
      this.prisma.mobileFavorite.deleteMany({ where: { userId } }),
      this.prisma.favorite.deleteMany({ where: { userId } }),
    ]);
  }
}
