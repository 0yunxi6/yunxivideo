import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { MobileAuthService } from './mobile-auth.service';
import { Public } from '../auth/decorators/public.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../auth/decorators/current-user.decorator';
import { SkipResponseWrapper } from '../common/decorators/skip-response-wrapper.decorator';

/**
 * 移动端认证路由（返回 App 期望的裸 JSON，不经统一响应外壳）。
 * 路径在 /api 全局前缀下，前缀 m/ 与网页端 auth 区分，互不影响。
 */
@ApiTags('移动端·认证')
@Controller('m/auth')
@SkipResponseWrapper()
export class MobileAuthController {
  constructor(private readonly auth: MobileAuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  register(@Body() body: { username?: string; password?: string }) {
    return this.auth.register(body.username ?? '', body.password ?? '');
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() body: { username?: string; password?: string }) {
    return this.auth.login(body.username ?? '', body.password ?? '');
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const me = await this.auth.me(user.userId);
    return { user: me };
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout() {
    // 单 token 无服务端会话，登出由客户端清 token 即可
    return { ok: true };
  }
}
