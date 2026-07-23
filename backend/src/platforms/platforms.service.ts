import { Injectable, NotFoundException } from '@nestjs/common';
import { Platform } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePlatformDto } from './dto/create-platform.dto';
import { UpdatePlatformDto } from './dto/update-platform.dto';

@Injectable()
export class PlatformsService {
  private enabledCache: { data: Platform[]; expires: number } | null = null;
  private static readonly CACHE_TTL_MS = 30_000;

  constructor(private readonly prisma: PrismaService) {}

  private invalidateCache() {
    this.enabledCache = null;
  }

  /** 公开：启用的平台列表，带缓存 */
  async listEnabled(): Promise<Platform[]> {
    const now = Date.now();
    if (this.enabledCache && this.enabledCache.expires > now) {
      return this.enabledCache.data;
    }
    const data = await this.prisma.platform.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    this.enabledCache = { data, expires: now + PlatformsService.CACHE_TTL_MS };
    return data;
  }

  /** 供 resolve 模块做 SSRF 域名白名单校验 */
  async getEnabledDomains(): Promise<string[]> {
    const platforms = await this.listEnabled();
    return platforms.map((p) => p.domain.toLowerCase());
  }

  listAll(): Promise<Platform[]> {
    return this.prisma.platform.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string): Promise<Platform> {
    const platform = await this.prisma.platform.findUnique({ where: { id } });
    if (!platform) {
      throw new NotFoundException('平台不存在');
    }
    return platform;
  }

  async create(dto: CreatePlatformDto): Promise<Platform> {
    const platform = await this.prisma.platform.create({
      data: { ...dto, domain: dto.domain.toLowerCase() },
    });
    this.invalidateCache();
    return platform;
  }

  async update(id: string, dto: UpdatePlatformDto): Promise<Platform> {
    await this.findOne(id);
    const platform = await this.prisma.platform.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.domain ? { domain: dto.domain.toLowerCase() } : {}),
      },
    });
    this.invalidateCache();
    return platform;
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);
    await this.prisma.platform.delete({ where: { id } });
    this.invalidateCache();
  }
}
