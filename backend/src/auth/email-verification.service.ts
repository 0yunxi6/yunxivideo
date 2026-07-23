import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';
import { MailService } from './mail.service';

const VERIFICATION_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly mail: MailService,
  ) {}

  private hash(email: string, code: string): string {
    return createHash('sha256')
      .update(`email-verification:${email}:${code}:${this.config.jwtRefreshSecret}`)
      .digest('hex');
  }

  async issueForUser(user: { id: string; email: string; isEmailVerified: boolean }) {
    if (!this.mail.isConfigured()) {
      await this.mail.sendEmailVerificationCode('', '');
    }
    if (user.isEmailVerified) return { accepted: true, verified: true };

    const email = user.email.trim().toLowerCase();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.emailVerificationToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    const token = await this.prisma.emailVerificationToken.create({
      data: {
        userId: user.id,
        codeHash: this.hash(email, code),
        expiresAt: new Date(Date.now() + VERIFICATION_TTL_MS),
      },
    });
    try {
      await this.mail.sendEmailVerificationCode(email, code);
    } catch (error) {
      await this.prisma.emailVerificationToken.update({
        where: { id: token.id },
        data: { usedAt: new Date() },
      });
      throw error;
    }
    return { accepted: true, verified: false };
  }

  async request(emailValue: string) {
    const email = emailValue.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return { accepted: true };
    return this.issueForUser(user);
  }

  async confirm(emailValue: string, code: string): Promise<{ userId: string }> {
    const email = emailValue.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    const token = user
      ? await this.prisma.emailVerificationToken.findFirst({
          where: { userId: user.id, usedAt: null },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const invalid = () => new UnauthorizedException('验证码无效或已过期');
    if (
      !user ||
      !user.isActive ||
      !token ||
      token.expiresAt <= new Date() ||
      token.attempts >= MAX_ATTEMPTS
    ) {
      throw invalid();
    }

    const actual = Buffer.from(this.hash(email, code), 'hex');
    const expected = Buffer.from(token.codeHash, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      await this.prisma.emailVerificationToken.update({
        where: { id: token.id },
        data: { attempts: { increment: 1 } },
      });
      throw invalid();
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { isEmailVerified: true },
      }),
      this.prisma.emailVerificationToken.update({
        where: { id: token.id },
        data: { usedAt: new Date() },
      }),
    ]);
    return { userId: user.id };
  }
}
