import { Injectable, Logger } from '@nestjs/common';
import { AuditAction, AuditStatus, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/decorators/current-user.decorator';

interface AuditQuery {
  q?: string;
  module?: string;
  action?: AuditAction;
  status?: AuditStatus;
  page?: number;
  pageSize?: number;
}

interface AuditRecordInput {
  action: AuditAction;
  module: string;
  message: string;
  status?: AuditStatus;
  targetId?: string | null;
  targetName?: string | null;
  detail?: Prisma.InputJsonValue;
  user?: AuthUser;
  request?: Request;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditRecordInput): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: input.action,
          module: input.module,
          message: input.message,
          status: input.status ?? AuditStatus.SUCCESS,
          targetId: input.targetId ?? null,
          targetName: input.targetName ?? null,
          detail: input.detail ?? Prisma.JsonNull,
          operatorId: input.user?.userId,
          operatorEmail: input.user?.email,
          ip: this.clientIp(input.request),
          userAgent: input.request?.headers['user-agent'],
        },
      });
    } catch (error) {
      this.logger.warn(`写入操作日志失败: ${(error as Error).message}`);
    }
  }

  async list(query: AuditQuery) {
    const page = this.sanitizeNumber(query.page, 1, 1, 10_000);
    const pageSize = this.sanitizeNumber(query.pageSize, 12, 5, 80);
    const q = query.q?.trim();
    const where: Prisma.AuditLogWhereInput = {};

    if (q) {
      where.OR = [
        { message: { contains: q, mode: 'insensitive' } },
        { targetName: { contains: q, mode: 'insensitive' } },
        { operatorEmail: { contains: q, mode: 'insensitive' } },
        { module: { contains: q, mode: 'insensitive' } },
        { ip: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (query.module && query.module !== 'all') {
      where.module = query.module;
    }
    if (query.action) {
      where.action = query.action;
    }
    if (query.status) {
      where.status = query.status;
    }

    const [total, items, actionStats, moduleStats] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          operator: {
            select: {
              id: true,
              email: true,
              displayName: true,
              avatar: true,
            },
          },
        },
      }),
      this.prisma.auditLog.groupBy({
        by: ['action'],
        where,
        _count: { _all: true },
      }),
      this.prisma.auditLog.groupBy({
        by: ['module'],
        where,
        _count: { _all: true },
        orderBy: { _count: { module: 'desc' } },
        take: 8,
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      items,
      stats: {
        byAction: actionStats.map((item) => ({
          action: item.action,
          count: item._count._all,
        })),
        byModule: moduleStats.map((item) => ({
          module: item.module,
          count: item._count._all,
        })),
      },
    };
  }

  async recent(limit = 8) {
    return this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: this.sanitizeNumber(limit, 8, 1, 20),
      include: {
        operator: {
          select: {
            id: true,
            email: true,
            displayName: true,
            avatar: true,
          },
        },
      },
    });
  }

  private sanitizeNumber(value: number | undefined, fallback: number, min: number, max: number) {
    const normalized = value ?? fallback;
    if (!Number.isFinite(normalized)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(normalized)));
  }

  private clientIp(request?: Request) {
    if (!request) return undefined;
    const forwarded = request.headers['x-forwarded-for'];
    if (Array.isArray(forwarded)) return forwarded[0];
    if (forwarded) return forwarded.split(',')[0]?.trim();
    return request.ip;
  }
}
