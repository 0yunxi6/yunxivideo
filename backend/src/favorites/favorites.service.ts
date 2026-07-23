import { ConflictException, Injectable } from '@nestjs/common';
import { Favorite, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFavoriteDto } from './dto/create-favorite.dto';

@Injectable()
export class FavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string): Promise<Favorite[]> {
    return this.prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async add(userId: string, dto: CreateFavoriteDto): Promise<Favorite> {
    try {
      const favorite = await this.prisma.favorite.create({
        data: {
          userId,
          providerId: dto.providerId,
          vodId: dto.vodId,
          title: dto.title,
          cover: dto.cover ?? null,
          remarks: dto.remarks ?? null,
        },
      });
      await this.prisma.mobileFavorite.updateMany({
        where: {
          userId,
          catalogRef: `${dto.providerId}:${dto.vodId}`,
        },
        data: {
          title: dto.title,
          seriesTitle: dto.title,
          cover: dto.cover ?? '',
          note: dto.remarks ?? '',
        },
      });
      return favorite;
    } catch (err) {
      // @@unique([userId, providerId, vodId]) 冲突
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('已经收藏过该影片');
      }
      throw err;
    }
  }

  async remove(userId: string, id: string): Promise<void> {
    const row = await this.prisma.favorite.findFirst({
      where: { id, userId },
      select: { providerId: true, vodId: true },
    });
    await this.prisma.$transaction([
      this.prisma.favorite.deleteMany({ where: { id, userId } }),
      ...(row
        ? [
            this.prisma.mobileFavorite.deleteMany({
              where: {
                userId,
                catalogRef: `${row.providerId}:${row.vodId}`,
              },
            }),
          ]
        : []),
    ]);
  }

  /** 按影片维度取消收藏（详情页用 providerId+vodId 切换收藏态） */
  async removeByVod(
    userId: string,
    providerId: string,
    vodId: string,
  ): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.favorite.deleteMany({
        where: { userId, providerId, vodId },
      }),
      this.prisma.mobileFavorite.deleteMany({
        where: { userId, catalogRef: `${providerId}:${vodId}` },
      }),
    ]);
  }
}
