import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { QrLoginStatus } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

const QR_LOGIN_TTL_MS = 2 * 60_000;

@Injectable()
export class QrLoginService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private challengeMatches(value: string, expectedHash: string): boolean {
    const actual = Buffer.from(this.hash(value), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  async create(browserUserAgent?: string) {
    const challenge = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + QR_LOGIN_TTL_MS);
    const session = await this.prisma.qrLoginSession.create({
      data: {
        challengeHash: this.hash(challenge),
        browserUserAgent: browserUserAgent?.slice(0, 255) ?? null,
        expiresAt,
      },
      select: { id: true },
    });
    return {
      sessionId: session.id,
      challenge,
      expiresAt: expiresAt.toISOString(),
      qrContent: `yunqi://login?session=${encodeURIComponent(session.id)}&challenge=${encodeURIComponent(challenge)}`,
    };
  }

  async poll(sessionId: string, challenge: string, userAgent?: string) {
    const session = await this.prisma.qrLoginSession.findUnique({
      where: { id: sessionId },
    });
    if (!session || !this.challengeMatches(challenge, session.challengeHash)) {
      throw new NotFoundException('扫码登录会话不存在');
    }
    if (session.expiresAt <= new Date()) {
      if (session.status === QrLoginStatus.PENDING) {
        await this.prisma.qrLoginSession.update({
          where: { id: session.id },
          data: { status: QrLoginStatus.EXPIRED },
        });
      }
      return { status: 'expired' as const };
    }
    if (session.status === QrLoginStatus.PENDING) {
      return { status: 'pending' as const };
    }
    if (session.status === QrLoginStatus.CANCELLED) {
      return { status: 'cancelled' as const };
    }
    if (session.status === QrLoginStatus.CONSUMED) {
      return { status: 'consumed' as const };
    }
    if (session.status !== QrLoginStatus.CONFIRMED || !session.userId) {
      return { status: 'expired' as const };
    }

    const result = await this.auth.issueTokensForUser(session.userId, userAgent);
    const consumed = await this.prisma.qrLoginSession.updateMany({
      where: { id: session.id, status: QrLoginStatus.CONFIRMED },
      data: { status: QrLoginStatus.CONSUMED, consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new ConflictException('扫码登录会话已被使用');
    }
    return { status: 'confirmed' as const, ...result };
  }

  async confirm(sessionId: string, challenge: string, userId: string) {
    const session = await this.prisma.qrLoginSession.findUnique({
      where: { id: sessionId },
    });
    if (!session || !this.challengeMatches(challenge, session.challengeHash)) {
      throw new NotFoundException('二维码无效');
    }
    if (session.expiresAt <= new Date()) {
      throw new ConflictException('二维码已过期');
    }
    const updated = await this.prisma.qrLoginSession.updateMany({
      where: { id: sessionId, status: QrLoginStatus.PENDING },
      data: {
        status: QrLoginStatus.CONFIRMED,
        userId,
        confirmedAt: new Date(),
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException('二维码已确认或已失效');
    }
    return { confirmed: true };
  }

  async cancel(sessionId: string, challenge: string) {
    const session = await this.prisma.qrLoginSession.findUnique({
      where: { id: sessionId },
    });
    if (!session || !this.challengeMatches(challenge, session.challengeHash)) {
      throw new UnauthorizedException('扫码登录会话校验失败');
    }
    await this.prisma.qrLoginSession.updateMany({
      where: { id: sessionId, status: QrLoginStatus.PENDING },
      data: { status: QrLoginStatus.CANCELLED },
    });
    return { cancelled: true };
  }
}
