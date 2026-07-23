import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role, User } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';

export interface MobileUser {
  id: string;
  username: string;
  role: Role;
}

export interface MobileAuthResult {
  user: MobileUser;
  token: string;
}

/**
 * 移动端认证：复用 User 表与 JWT access 密钥（与网页端同一套用户）。
 * App 用单 token（Bearer），故只签 access token，TTL 较长方便移动端长期登录。
 * username 直接当作账号（存于 email 列，兼容已有账号如 yunxi）。
 */
@Injectable()
export class MobileAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  private toMobileUser(user: User): MobileUser {
    return {
      id: user.id,
      username: user.displayName || user.email,
      role: user.role,
    };
  }

  private async signToken(user: User): Promise<string> {
    return this.jwt.signAsync(
      { sub: user.id, email: user.email, role: user.role },
      { secret: this.config.jwtAccessSecret, expiresIn: '30d' },
    );
  }

  async register(
    username: string,
    password: string,
  ): Promise<MobileAuthResult> {
    const account = username.trim().toLowerCase();
    if (account.length < 2) {
      throw new ConflictException('用户名至少 2 个字符');
    }
    if (password.length < 6) {
      throw new ConflictException('密码至少 6 位');
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: account },
    });
    if (existing) {
      throw new ConflictException('该用户名已被注册');
    }
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const user = await this.prisma.user.create({
      data: { email: account, passwordHash, displayName: username.trim() },
    });
    return { user: this.toMobileUser(user), token: await this.signToken(user) };
  }

  async login(username: string, password: string): Promise<MobileAuthResult> {
    const account = username.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: account },
    });
    const invalid = () => new UnauthorizedException('用户名或密码错误');
    if (!user || !user.isActive) {
      await argon2.hash(password).catch(() => undefined);
      throw invalid();
    }
    const ok = await argon2.verify(user.passwordHash, password);
    if (!ok) throw invalid();
    return { user: this.toMobileUser(user), token: await this.signToken(user) };
  }

  async me(userId: string): Promise<MobileUser | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    return user ? this.toMobileUser(user) : null;
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ): Promise<void> {
    if (newPassword.length < 6) {
      throw new ConflictException('新密码至少 6 位');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');
    const ok = await argon2.verify(user.passwordHash, oldPassword);
    if (!ok) throw new UnauthorizedException('原密码错误');
    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  }
}
