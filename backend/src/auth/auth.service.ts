import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuditAction, AuditStatus, Role, User } from '@prisma/client';
import type { Request } from 'express';
import * as argon2 from 'argon2';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfigService } from '../config/app-config.service';
import { AuditService } from '../audit/audit.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import type { JwtPayload } from './strategies/jwt.strategy';
import { EmailVerificationService } from './email-verification.service';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface PublicUser {
  id: string;
  email: string;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
  role: Role;
  isEmailVerified: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  private toPublicUser(user: User): PublicUser {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatar: user.avatar,
      bio: user.bio,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
    };
  }

  /** refresh token 仅存哈希，便于吊销且不可逆 */
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async register(dto: RegisterDto): Promise<{ email: string; verificationRequired: true }> {
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('该邮箱已被注册');
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        displayName: dto.displayName ?? null,
      },
    });

    try {
      await this.emailVerification.issueForUser(user);
    } catch (error) {
      await this.prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
      throw error;
    }
    return { email: user.email, verificationRequired: true };
  }

  async login(
    dto: LoginDto,
    request?: Request,
  ): Promise<{ user: PublicUser } & AuthTokens> {
    const email = dto.email.toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    // 统一错误信息，避免泄露「邮箱是否存在」
    const invalid = () => new UnauthorizedException('邮箱或密码错误');

    if (!user || !user.isActive) {
      // 即使用户不存在也跑一次校验，缓解时序侧信道
      await argon2.hash(dto.password).catch(() => undefined);
      await this.recordLogin({
        email,
        request,
        status: AuditStatus.FAILED,
        message: user && !user.isActive ? '登录失败：账号已停用' : '登录失败：账号或密码错误',
        targetId: user?.id,
      });
      throw invalid();
    }

    if (!user.isEmailVerified) {
      throw new UnauthorizedException('请先完成邮箱验证');
    }

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) {
      await this.recordLogin({
        email,
        request,
        status: AuditStatus.FAILED,
        message: '登录失败：账号或密码错误',
        targetId: user.id,
      });
      throw invalid();
    }

    const tokens = await this.issueTokens(user, request?.headers['user-agent']);
    await this.recordLogin({
      email,
      request,
      status: AuditStatus.SUCCESS,
      message: `登录成功：${user.displayName || user.email}`,
      targetId: user.id,
      displayName: user.displayName,
      role: user.role,
    });
    return { user: this.toPublicUser(user), ...tokens };
  }

  private async recordLogin({
    email,
    request,
    status,
    message,
    targetId,
    displayName,
    role,
  }: {
    email: string;
    request?: Request;
    status: AuditStatus;
    message: string;
    targetId?: string;
    displayName?: string | null;
    role?: Role;
  }) {
    await this.audit.record({
      action: AuditAction.LOGIN,
      module: '登录日志',
      status,
      targetId,
      targetName: displayName || email,
      message,
      detail: {
        email,
        userAgent: request?.headers['user-agent'] ?? null,
      },
      user:
        status === AuditStatus.SUCCESS && targetId
          ? { userId: targetId, email, role: role ?? Role.USER }
          : undefined,
      request,
    });
  }

  /** 签发 access + refresh，并持久化 refresh 哈希 */
  private async issueTokens(
    user: User,
    userAgent?: string,
  ): Promise<AuthTokens> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.jwtAccessSecret,
      expiresIn: this.config.jwtAccessTtl,
    });

    // refresh 加入 jti，确保每次签发唯一，支持旋转
    const jti = randomUUID();
    const refreshToken = await this.jwt.signAsync(
      { ...payload, jti },
      {
        secret: this.config.jwtRefreshSecret,
        expiresIn: this.config.jwtRefreshTtl,
      },
    );

    const decoded = this.jwt.decode(refreshToken) as { exp: number };
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(refreshToken),
        userAgent: userAgent?.slice(0, 255) ?? null,
        expiresAt: new Date(decoded.exp * 1000),
      },
    });

    return { accessToken, refreshToken };
  }

  async issueTokensForUser(
    userId: string,
    userAgent?: string,
  ): Promise<{ user: PublicUser } & AuthTokens> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('账号不可用');
    }
    return {
      user: this.toPublicUser(user),
      ...(await this.issueTokens(user, userAgent)),
    };
  }

  /** 旋转 refresh：校验旧的、吊销它、签发新的 */
  async refresh(
    refreshToken: string,
    userAgent?: string,
  ): Promise<AuthTokens> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.jwtRefreshSecret,
      });
    } catch {
      throw new UnauthorizedException('refresh token 无效或已过期');
    }

    const tokenHash = this.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });

    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      throw new UnauthorizedException('refresh token 无效或已过期');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('账号不可用');
    }

    // 旋转：吊销旧 token，再签发新对
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    return this.issueTokens(user, userAgent);
  }

  /** 登出：吊销该 refresh token */
  async logout(refreshToken: string): Promise<void> {
    const tokenHash = this.hashToken(refreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async getProfile(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('用户不存在');
    }
    return this.toPublicUser(user);
  }

  /** 更新个人资料：昵称 / 头像 / 签名 */
  async updateProfile(
    userId: string,
    data: { displayName?: string; avatar?: string; bio?: string },
  ): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('用户不存在');
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.displayName !== undefined
          ? { displayName: data.displayName.trim() || null }
          : {}),
        ...(data.avatar !== undefined ? { avatar: data.avatar || null } : {}),
        ...(data.bio !== undefined ? { bio: data.bio.trim() || null } : {}),
      },
    });
    return this.toPublicUser(updated);
  }

  /** 修改密码：校验原密码后更新 */
  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ): Promise<void> {
    if (newPassword.length < 8) {
      throw new ConflictException('新密码至少 8 位');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('用户不存在');
    }
    const ok = await argon2.verify(user.passwordHash, oldPassword);
    if (!ok) {
      throw new UnauthorizedException('原密码错误');
    }
    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
    // 安全起见：改密后吊销所有 refresh token，强制其他设备重新登录
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
