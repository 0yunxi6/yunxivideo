import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma, Role } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateUserDto } from './dto/update-user.dto';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';

interface UsersQuery {
  q: string;
  role: string;
  status: string;
  page: number;
  pageSize: number;
}

interface ActivityQuery {
  q: string;
  user: string;
  channel: string;
  range: string;
  historyPage: number;
  favoritePage: number;
  pageSize: number;
}

type ActivityChannel = 'all' | 'web' | 'mobile';
type ActivityItemChannel = 'WEB' | 'MOBILE';

interface ActivityUserInfo {
  email: string;
  displayName: string | null;
}

interface ActivityHistoryItem {
  id: string;
  title: string;
  episodeName: string | null;
  providerId: string;
  vodId: string;
  positionSec: number;
  durationSec: number;
  playedAt: Date;
  user: ActivityUserInfo;
  channel: ActivityItemChannel;
  platformLabel: string | null;
  playCount: number | null;
  quality: string | null;
  sourceUrl: string | null;
}

interface ActivityFavoriteItem {
  id: string;
  title: string;
  providerId: string;
  vodId: string;
  remarks: string | null;
  createdAt: Date;
  user: ActivityUserInfo;
  channel: ActivityItemChannel;
  platformLabel: string | null;
  sourceUrl: string | null;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private startOfToday(): Date {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  private sanitizePage(
    value: number,
    fallback: number,
    min: number,
    max: number,
  ): number {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(value)));
  }

  async overview() {
    const today = this.startOfToday();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const now = new Date();

    const [
      totalUsers,
      activeUsers,
      adminUsers,
      newUsersToday,
      newUsersYesterday,
      playsTotal,
      mobilePlaysTotal,
      playsToday,
      mobilePlaysToday,
      playsLast7Days,
      mobilePlaysLast7Days,
      favoritesTotal,
      mobileFavoritesTotal,
      activeSessions,
      providers,
      sources,
      platforms,
      latestUsers,
      recentHistory,
      favoriteLeaders,
      recentAuditLogs,
      dbHealth,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { isActive: true } }),
      this.prisma.user.count({ where: { role: Role.ADMIN } }),
      this.prisma.user.count({ where: { createdAt: { gte: today } } }),
      this.prisma.user.count({
        where: { createdAt: { gte: yesterday, lt: today } },
      }),
      this.prisma.playHistory.count(),
      this.prisma.mobileHistory.count(),
      this.prisma.playHistory.count({ where: { playedAt: { gte: today } } }),
      this.prisma.mobileHistory.count({ where: { updatedAt: { gte: today } } }),
      this.prisma.playHistory.count({ where: { playedAt: { gte: weekAgo } } }),
      this.prisma.mobileHistory.count({ where: { updatedAt: { gte: weekAgo } } }),
      this.prisma.favorite.count(),
      this.prisma.mobileFavorite.count(),
      this.prisma.refreshToken.count({
        where: { revokedAt: null, expiresAt: { gt: now } },
      }),
      this.prisma.contentProvider.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.parseSource.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.platform.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.user.findMany({
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      }),
      this.prisma.playHistory.findMany({
        orderBy: { playedAt: 'desc' },
        take: 8,
        select: {
          id: true,
          title: true,
          episodeName: true,
          providerId: true,
          vodId: true,
          playedAt: true,
          user: { select: { email: true, displayName: true } },
        },
      }),
      this.prisma.favorite.groupBy({
        by: ['providerId', 'vodId', 'title'],
        _count: { _all: true },
        orderBy: { _count: { title: 'desc' } },
        take: 8,
      }),
      this.audit.recent(8),
      this.checkDatabase(),
    ]);

    return {
      metrics: {
        totalUsers,
        activeUsers,
        disabledUsers: totalUsers - activeUsers,
        adminUsers,
        newUsersToday,
        newUsersYesterday,
        playsTotal: playsTotal + mobilePlaysTotal,
        playsToday: playsToday + mobilePlaysToday,
        playsLast7Days: playsLast7Days + mobilePlaysLast7Days,
        favoritesTotal: favoritesTotal + mobileFavoritesTotal,
        activeSessions,
        providersTotal: providers.length,
        providersEnabled: providers.filter((item) => item.enabled).length,
        sourcesTotal: sources.length,
        sourcesEnabled: sources.filter((item) => item.enabled).length,
        platformsTotal: platforms.length,
        platformsEnabled: platforms.filter((item) => item.enabled).length,
      },
      health: {
        api: 'up',
        database: dbHealth,
        uptimeSec: Math.floor(process.uptime()),
        checkedAt: new Date().toISOString(),
      },
      resources: {
        providers,
        sources,
        platforms,
      },
      latestUsers,
      recentHistory,
      favoriteLeaders: favoriteLeaders.map((item) => ({
        providerId: item.providerId,
        vodId: item.vodId,
        title: item.title,
        count: item._count._all,
      })),
      recentAuditLogs,
    };
  }

  async users(query: UsersQuery) {
    const page = this.sanitizePage(query.page, 1, 1, 10_000);
    const pageSize = this.sanitizePage(query.pageSize, 12, 5, 50);
    const q = query.q.trim();
    const now = new Date();

    const where: Prisma.UserWhereInput = {};
    if (q) {
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { displayName: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (query.role === Role.ADMIN || query.role === Role.USER) {
      where.role = query.role;
    }
    if (query.status === 'active') {
      where.isActive = true;
    } else if (query.status === 'disabled') {
      where.isActive = false;
    }

    const [total, items] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              history: true,
              favorites: true,
              refreshTokens: {
                where: { revokedAt: null, expiresAt: { gt: now } },
              },
            },
          },
        },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      items: items.map(({ _count, ...item }) => ({
        ...item,
        counts: {
          history: _count.history,
          favorites: _count.favorites,
          activeSessions: _count.refreshTokens,
        },
      })),
    };
  }

  async updateUser(
    id: string,
    dto: UpdateUserDto,
    currentUser: AuthUser,
    request?: Request,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new NotFoundException('用户不存在');
    }

    if (id === currentUser.userId && dto.isActive === false) {
      throw new BadRequestException('不能停用当前登录的管理员账号');
    }

    if (id === currentUser.userId && dto.role === Role.USER) {
      throw new BadRequestException('不能移除自己的管理员权限');
    }

    const nextRole = dto.role ?? user.role;
    const nextActive = dto.isActive ?? user.isActive;
    if (user.role === Role.ADMIN && (nextRole !== Role.ADMIN || !nextActive)) {
      const activeAdminCount = await this.prisma.user.count({
        where: { role: Role.ADMIN, isActive: true, NOT: { id } },
      });
      if (activeAdminCount === 0) {
        throw new BadRequestException('至少需要保留一个可用管理员账号');
      }
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: dto,
      select: {
        id: true,
        email: true,
        displayName: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (dto.isActive === false) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await this.audit.record({
      action: AuditAction.UPDATE,
      module: '用户管理',
      targetId: updated.id,
      targetName: updated.displayName || updated.email,
      message: `更新用户 ${updated.displayName || updated.email}`,
      detail: {
        before: {
          role: user.role,
          isActive: user.isActive,
          displayName: user.displayName,
        },
        after: {
          role: updated.role,
          isActive: updated.isActive,
          displayName: updated.displayName,
        },
      },
      user: currentUser,
      request,
    });

    return updated;
  }

  async activity(query: ActivityQuery) {
    const pageSize = this.sanitizePage(query.pageSize, 12, 5, 50);
    const historyPage = this.sanitizePage(query.historyPage, 1, 1, 1_000);
    const favoritePage = this.sanitizePage(query.favoritePage, 1, 1, 1_000);
    const q = query.q.trim();
    const userKeyword = query.user.trim();
    const channel = this.normalizeActivityChannel(query.channel);
    const fromDate = this.activityRangeStart(query.range);
    const includeWeb = channel === 'all' || channel === 'web';
    const includeMobile = channel === 'all' || channel === 'mobile';
    const historyTake = historyPage * pageSize;
    const favoriteTake = favoritePage * pageSize;

    const historyWhere: Prisma.PlayHistoryWhereInput = {};
    const favoriteWhere: Prisma.FavoriteWhereInput = {};
    const mobileHistoryWhere: Prisma.MobileHistoryWhereInput = {};
    const mobileFavoriteWhere: Prisma.MobileFavoriteWhereInput = {};
    if (q) {
      historyWhere.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { episodeName: { contains: q, mode: 'insensitive' } },
        { providerId: { contains: q, mode: 'insensitive' } },
        { vodId: { contains: q, mode: 'insensitive' } },
      ];
      favoriteWhere.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { remarks: { contains: q, mode: 'insensitive' } },
        { providerId: { contains: q, mode: 'insensitive' } },
        { vodId: { contains: q, mode: 'insensitive' } },
      ];
      mobileHistoryWhere.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { seriesTitle: { contains: q, mode: 'insensitive' } },
        { episode: { contains: q, mode: 'insensitive' } },
        { platform: { contains: q, mode: 'insensitive' } },
        { platformLabel: { contains: q, mode: 'insensitive' } },
        { apiName: { contains: q, mode: 'insensitive' } },
        { sourceUrl: { contains: q, mode: 'insensitive' } },
      ];
      mobileFavoriteWhere.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { seriesTitle: { contains: q, mode: 'insensitive' } },
        { episode: { contains: q, mode: 'insensitive' } },
        { platform: { contains: q, mode: 'insensitive' } },
        { platformLabel: { contains: q, mode: 'insensitive' } },
        { note: { contains: q, mode: 'insensitive' } },
        { sourceUrl: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (userKeyword) {
      const userWhere = {
        OR: [
          { email: { contains: userKeyword, mode: 'insensitive' } },
          { displayName: { contains: userKeyword, mode: 'insensitive' } },
        ],
      } satisfies Prisma.UserWhereInput;
      historyWhere.user = userWhere;
      favoriteWhere.user = userWhere;
      mobileHistoryWhere.user = userWhere;
      mobileFavoriteWhere.user = userWhere;
    }
    if (fromDate) {
      historyWhere.playedAt = { gte: fromDate };
      favoriteWhere.createdAt = { gte: fromDate };
      mobileHistoryWhere.updatedAt = { gte: fromDate };
      mobileFavoriteWhere.createdAt = { gte: fromDate };
    }

    const [
      webHistoryTotal,
      mobileHistoryTotal,
      webFavoriteTotal,
      mobileFavoriteTotal,
      webHistory,
      mobileHistory,
      webFavorites,
      mobileFavorites,
      webHistoryUsers,
      mobileHistoryUsers,
      webFavoriteUsers,
      mobileFavoriteUsers,
    ] = await Promise.all([
      includeWeb
        ? this.prisma.playHistory.count({ where: historyWhere })
        : Promise.resolve(0),
      includeMobile
        ? this.prisma.mobileHistory.count({ where: mobileHistoryWhere })
        : Promise.resolve(0),
      includeWeb
        ? this.prisma.favorite.count({ where: favoriteWhere })
        : Promise.resolve(0),
      includeMobile
        ? this.prisma.mobileFavorite.count({ where: mobileFavoriteWhere })
        : Promise.resolve(0),
      includeWeb
        ? this.prisma.playHistory.findMany({
            where: historyWhere,
            orderBy: { playedAt: 'desc' },
            take: historyTake,
            select: {
              id: true,
              title: true,
              episodeName: true,
              providerId: true,
              vodId: true,
              positionSec: true,
              durationSec: true,
              playedAt: true,
              user: { select: { email: true, displayName: true } },
            },
          })
        : Promise.resolve([]),
      includeMobile
        ? this.prisma.mobileHistory.findMany({
            where: mobileHistoryWhere,
            orderBy: { updatedAt: 'desc' },
            take: historyTake,
            select: {
              id: true,
              title: true,
              seriesTitle: true,
              episode: true,
              sourceUrl: true,
              platform: true,
              platformLabel: true,
              apiUrl: true,
              apiName: true,
              quality: true,
              playCount: true,
              positionSeconds: true,
              durationSeconds: true,
              updatedAt: true,
              user: { select: { email: true, displayName: true } },
            },
          })
        : Promise.resolve([]),
      includeWeb
        ? this.prisma.favorite.findMany({
            where: favoriteWhere,
            orderBy: { createdAt: 'desc' },
            take: favoriteTake,
            select: {
              id: true,
              title: true,
              providerId: true,
              vodId: true,
              remarks: true,
              createdAt: true,
              user: { select: { email: true, displayName: true } },
            },
          })
        : Promise.resolve([]),
      includeMobile
        ? this.prisma.mobileFavorite.findMany({
            where: mobileFavoriteWhere,
            orderBy: { createdAt: 'desc' },
            take: favoriteTake,
            select: {
              id: true,
              title: true,
              seriesTitle: true,
              episode: true,
              sourceUrl: true,
              platform: true,
              platformLabel: true,
              note: true,
              createdAt: true,
              user: { select: { email: true, displayName: true } },
            },
          })
        : Promise.resolve([]),
      includeWeb
        ? this.prisma.playHistory.groupBy({
            by: ['userId'],
            where: historyWhere,
            _count: { _all: true },
          })
        : Promise.resolve([]),
      includeMobile
        ? this.prisma.mobileHistory.groupBy({
            by: ['userId'],
            where: mobileHistoryWhere,
            _count: { _all: true },
          })
        : Promise.resolve([]),
      includeWeb
        ? this.prisma.favorite.groupBy({
            by: ['userId'],
            where: favoriteWhere,
            _count: { _all: true },
          })
        : Promise.resolve([]),
      includeMobile
        ? this.prisma.mobileFavorite.groupBy({
            by: ['userId'],
            where: mobileFavoriteWhere,
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);

    const historyTotal = webHistoryTotal + mobileHistoryTotal;
    const favoriteTotal = webFavoriteTotal + mobileFavoriteTotal;
    const historyUsers = new Set([
      ...webHistoryUsers.map((item) => item.userId),
      ...mobileHistoryUsers.map((item) => item.userId),
    ]).size;
    const favoriteUsers = new Set([
      ...webFavoriteUsers.map((item) => item.userId),
      ...mobileFavoriteUsers.map((item) => item.userId),
    ]).size;
    const recentHistory = this.activityPage(
      [
        ...webHistory.map((item) => this.mapWebHistory(item)),
        ...mobileHistory.map((item) => this.mapMobileHistory(item)),
      ],
      historyPage,
      pageSize,
      (item) => item.playedAt,
    );
    const recentFavorites = this.activityPage(
      [
        ...webFavorites.map((item) => this.mapWebFavorite(item)),
        ...mobileFavorites.map((item) => this.mapMobileFavorite(item)),
      ],
      favoritePage,
      pageSize,
      (item) => item.createdAt,
    );

    return {
      filters: {
        q,
        user: userKeyword,
        channel,
        range: query.range,
        pageSize,
      },
      stats: {
        historyTotal,
        favoriteTotal,
        historyUsers,
        favoriteUsers,
        webHistoryTotal,
        mobileHistoryTotal,
        webFavoriteTotal,
        mobileFavoriteTotal,
      },
      history: {
        total: historyTotal,
        page: historyPage,
        pageSize,
        pageCount: Math.max(1, Math.ceil(historyTotal / pageSize)),
        items: recentHistory,
      },
      favorites: {
        total: favoriteTotal,
        page: favoritePage,
        pageSize,
        pageCount: Math.max(1, Math.ceil(favoriteTotal / pageSize)),
        items: recentFavorites,
      },
    };
  }

  private normalizeActivityChannel(channel: string): ActivityChannel {
    if (channel === 'web' || channel === 'mobile') return channel;
    return 'all';
  }

  private activityPage<T>(
    items: T[],
    page: number,
    pageSize: number,
    dateSelector: (item: T) => Date,
  ): T[] {
    const start = (page - 1) * pageSize;
    return items
      .sort((left, right) => dateSelector(right).getTime() - dateSelector(left).getTime())
      .slice(start, start + pageSize);
  }

  private mapWebHistory(item: {
    id: string;
    title: string;
    episodeName: string | null;
    providerId: string;
    vodId: string;
    positionSec: number;
    durationSec: number;
    playedAt: Date;
    user: ActivityUserInfo;
  }): ActivityHistoryItem {
    return {
      ...item,
      channel: 'WEB',
      platformLabel: null,
      playCount: null,
      quality: null,
      sourceUrl: null,
    };
  }

  private mapMobileHistory(item: {
    id: string;
    title: string;
    seriesTitle: string;
    episode: string;
    sourceUrl: string;
    platform: string;
    platformLabel: string;
    apiUrl: string;
    apiName: string;
    quality: string;
    playCount: number;
    positionSeconds: number;
    durationSeconds: number;
    updatedAt: Date;
    user: ActivityUserInfo;
  }): ActivityHistoryItem {
    const providerId =
      item.apiName || item.platformLabel || item.platform || item.apiUrl || '移动端';
    return {
      id: item.id,
      title: item.title || item.seriesTitle || '未命名内容',
      episodeName: item.episode || null,
      providerId,
      vodId: item.sourceUrl,
      positionSec: item.positionSeconds,
      durationSec: item.durationSeconds,
      playedAt: item.updatedAt,
      user: item.user,
      channel: 'MOBILE',
      platformLabel: item.platformLabel || item.platform || null,
      playCount: item.playCount,
      quality: item.quality || null,
      sourceUrl: item.sourceUrl,
    };
  }

  private mapWebFavorite(item: {
    id: string;
    title: string;
    providerId: string;
    vodId: string;
    remarks: string | null;
    createdAt: Date;
    user: ActivityUserInfo;
  }): ActivityFavoriteItem {
    return {
      ...item,
      channel: 'WEB',
      platformLabel: null,
      sourceUrl: null,
    };
  }

  private mapMobileFavorite(item: {
    id: string;
    title: string;
    seriesTitle: string;
    episode: string;
    sourceUrl: string;
    platform: string;
    platformLabel: string;
    note: string;
    createdAt: Date;
    user: ActivityUserInfo;
  }): ActivityFavoriteItem {
    const providerId = item.platformLabel || item.platform || '移动端';
    return {
      id: item.id,
      title: item.title || item.seriesTitle || '未命名内容',
      providerId,
      vodId: item.sourceUrl,
      remarks: item.note || item.episode || null,
      createdAt: item.createdAt,
      user: item.user,
      channel: 'MOBILE',
      platformLabel: item.platformLabel || item.platform || null,
      sourceUrl: item.sourceUrl,
    };
  }

  private activityRangeStart(range: string): Date | null {
    const now = new Date();
    if (range === 'today') return this.startOfToday();
    if (range === '7d') {
      const date = new Date(now);
      date.setDate(date.getDate() - 7);
      return date;
    }
    if (range === '30d') {
      const date = new Date(now);
      date.setDate(date.getDate() - 30);
      return date;
    }
    return null;
  }

  private async checkDatabase(): Promise<'up' | 'down'> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return 'up';
    } catch {
      return 'down';
    }
  }
}
