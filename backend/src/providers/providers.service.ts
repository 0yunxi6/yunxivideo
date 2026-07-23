import { Injectable, NotFoundException } from '@nestjs/common';
import { ContentProvider } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProviderDto } from './dto/create-provider.dto';
import { UpdateProviderDto } from './dto/update-provider.dto';

@Injectable()
export class ProvidersService {
  // 内容源读多写少，做进程内缓存
  private enabledCache: { data: ContentProvider[]; expires: number } | null =
    null;
  private static readonly CACHE_TTL_MS = 30_000;

  constructor(private readonly prisma: PrismaService) {}

  private invalidateCache() {
    this.enabledCache = null;
  }

  /** 启用的内容源（带缓存），供 catalog 使用 */
  async listEnabled(): Promise<ContentProvider[]> {
    const now = Date.now();
    if (this.enabledCache && this.enabledCache.expires > now) {
      return this.enabledCache.data;
    }
    const data = await this.prisma.contentProvider.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    this.enabledCache = { data, expires: now + ProvidersService.CACHE_TTL_MS };
    return data;
  }

  /** 取默认（排序最靠前的启用源） */
  async getDefault(): Promise<ContentProvider | null> {
    const list = await this.listEnabled();
    return list[0] ?? null;
  }

  async getEnabledById(id: string): Promise<ContentProvider> {
    const list = await this.listEnabled();
    const found = list.find((p) => p.id === id);
    if (!found) {
      throw new NotFoundException('内容源不存在或已停用');
    }
    return found;
  }

  listAll(): Promise<ContentProvider[]> {
    return this.prisma.contentProvider.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string): Promise<ContentProvider> {
    const provider = await this.prisma.contentProvider.findUnique({
      where: { id },
    });
    if (!provider) {
      throw new NotFoundException('内容源不存在');
    }
    return provider;
  }

  async create(dto: CreateProviderDto): Promise<ContentProvider> {
    const provider = await this.prisma.contentProvider.create({ data: dto });
    this.invalidateCache();
    return provider;
  }

  async update(id: string, dto: UpdateProviderDto): Promise<ContentProvider> {
    await this.findOne(id);
    const provider = await this.prisma.contentProvider.update({
      where: { id },
      data: dto,
    });
    this.invalidateCache();
    return provider;
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);
    await this.prisma.contentProvider.delete({ where: { id } });
    this.invalidateCache();
  }
}
