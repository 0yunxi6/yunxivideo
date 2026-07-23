import { Injectable } from '@nestjs/common';
import { PlayHistory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertHistoryDto } from './dto/create-history.dto';

@Injectable()
export class HistoryService {
  // 单用户保留的历史上限，超出则清理最旧的
  private static readonly MAX_PER_USER = 200;

  constructor(private readonly prisma: PrismaService) {}

  /** 续播：同一影片更新进度/分集，否则新建 */
  async upsert(
    userId: string,
    dto: UpsertHistoryDto,
  ): Promise<PlayHistory> {
    const record = await this.prisma.playHistory.upsert({
      where: {
        userId_providerId_vodId: {
          userId,
          providerId: dto.providerId,
          vodId: dto.vodId,
        },
      },
      update: {
        title: dto.title,
        cover: dto.cover ?? null,
        episodeIndex: dto.episodeIndex ?? 0,
        episodeName: dto.episodeName ?? null,
        positionSec: dto.positionSec ?? 0,
        durationSec: dto.durationSec ?? 0,
        playedAt: new Date(),
      },
      create: {
        userId,
        providerId: dto.providerId,
        vodId: dto.vodId,
        title: dto.title,
        cover: dto.cover ?? null,
        episodeIndex: dto.episodeIndex ?? 0,
        episodeName: dto.episodeName ?? null,
        positionSec: dto.positionSec ?? 0,
        durationSec: dto.durationSec ?? 0,
      },
    });

    await this.prisma.mobileHistory.updateMany({
      where: {
        userId,
        catalogRef: `${dto.providerId}:${dto.vodId}`,
      },
      data: {
        title: dto.title,
        seriesTitle: dto.title,
        cover: dto.cover ?? '',
        episode: dto.episodeName ?? '',
        positionSeconds: dto.positionSec ?? 0,
        durationSeconds: dto.durationSec ?? 0,
      },
    });

    void this.trim(userId);
    return record;
  }

  private async trim(userId: string): Promise<void> {
    const count = await this.prisma.playHistory.count({ where: { userId } });
    if (count <= HistoryService.MAX_PER_USER) return;
    const overflow = await this.prisma.playHistory.findMany({
      where: { userId },
      orderBy: { playedAt: 'asc' },
      take: count - HistoryService.MAX_PER_USER,
      select: { id: true },
    });
    await this.prisma.playHistory.deleteMany({
      where: { id: { in: overflow.map((r) => r.id) } },
    });
  }

  list(userId: string, limit = 50): Promise<PlayHistory[]> {
    return this.prisma.playHistory.findMany({
      where: { userId },
      orderBy: { playedAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    const row = await this.prisma.playHistory.findFirst({
      where: { id, userId },
      select: { providerId: true, vodId: true },
    });
    await this.prisma.$transaction([
      this.prisma.playHistory.deleteMany({ where: { id, userId } }),
      ...(row
        ? [
            this.prisma.mobileHistory.deleteMany({
              where: {
                userId,
                catalogRef: `${row.providerId}:${row.vodId}`,
              },
            }),
          ]
        : []),
    ]);
  }

  async clear(userId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.playHistory.deleteMany({ where: { userId } }),
      this.prisma.mobileHistory.deleteMany({ where: { userId } }),
    ]);
  }
}
