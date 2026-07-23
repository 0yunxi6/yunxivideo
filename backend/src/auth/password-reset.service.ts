import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';
import { MailService } from './mail.service';

const RESET_TTL_MS = 10 * 60_000;

@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly mail: MailService,
  ) {}

  private hash(email: string, code: string): string {
    return createHash('sha256')
      .update(`${email}:${code}:${this.config.jwtRefreshSecret}`)
      .digest('hex');
  }

  async request(emailValue: string) {
    if (!this.mail.isConfigured()) {
      await this.mail.sendPasswordResetCode('', '');
    }
    const email = emailValue.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return { accepted: true };

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        codeHash: this.hash(email, code),
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
      },
    });
    await this.mail.sendPasswordResetCode(email, code);
    return { accepted: true };
  }

  async confirm(emailValue: string, code: string, newPassword: string) {
    const email = emailValue.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    const token = user
      ? await this.prisma.passwordResetToken.findFirst({
          where: { userId: user.id, usedAt: null },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const invalid = () => new UnauthorizedException('验证码无效或已过期');
    if (!user || !token || token.expiresAt <= new Date() || token.attempts >= 5) {
      throw invalid();
    }
    const actual = Buffer.from(this.hash(email, code), 'hex');
    const expected = Buffer.from(token.codeHash, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      await this.prisma.passwordResetToken.update({
        where: { id: token.id },
        data: { attempts: { increment: 1 } },
      });
      throw invalid();
    }
    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      this.prisma.passwordResetToken.update({ where: { id: token.id }, data: { usedAt: new Date() } }),
      this.prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return { reset: true };
  }
}
