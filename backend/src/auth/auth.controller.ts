import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  Req,
  Param,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { Public } from './decorators/public.decorator';
import { QrLoginService } from './qr-login.service';
import { QrChallengeDto } from './dto/qr-login.dto';
import { ConfirmPasswordResetDto, RequestPasswordResetDto } from './dto/password-reset.dto';
import { PasswordResetService } from './password-reset.service';
import { EmailVerificationService } from './email-verification.service';
import {
  ConfirmEmailVerificationDto,
  RequestEmailVerificationDto,
} from './dto/email-verification.dto';
import {
  CurrentUser,
  type AuthUser,
} from './decorators/current-user.decorator';

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly qrLogin: QrLoginService,
    private readonly passwordReset: PasswordResetService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  @Post('password-reset/request')
  requestPasswordReset(@Body() dto: RequestPasswordResetDto) {
    return this.passwordReset.request(dto.email);
  }

  @Public()
  @Throttle({ default: { limit: 8, ttl: 15 * 60_000 } })
  @Post('password-reset/confirm')
  confirmPasswordReset(@Body() dto: ConfirmPasswordResetDto) {
    return this.passwordReset.confirm(dto.email, dto.code, dto.newPassword);
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  @Post('email-verification/request')
  requestEmailVerification(@Body() dto: RequestEmailVerificationDto) {
    return this.emailVerification.request(dto.email);
  }

  @Public()
  @Throttle({ default: { limit: 8, ttl: 15 * 60_000 } })
  @Post('email-verification/confirm')
  async confirmEmailVerification(
    @Body() dto: ConfirmEmailVerificationDto,
    @Req() req: Request,
  ) {
    const verified = await this.emailVerification.confirm(dto.email, dto.code);
    return this.authService.issueTokensForUser(
      verified.userId,
      req.headers['user-agent'],
    );
  }

  @Public()
  @Post('qr/session')
  createQrSession(@Req() req: Request) {
    return this.qrLogin.create(req.headers['user-agent']);
  }

  @Public()
  @Get('qr/session/:sessionId')
  pollQrSession(
    @Param('sessionId') sessionId: string,
    @Query('challenge') challenge: string,
    @Req() req: Request,
  ) {
    return this.qrLogin.poll(sessionId, challenge ?? '', req.headers['user-agent']);
  }

  @Post('qr/session/:sessionId/confirm')
  confirmQrSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: QrChallengeDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.qrLogin.confirm(sessionId, dto.challenge, user.userId);
  }

  @Public()
  @Post('qr/session/:sessionId/cancel')
  cancelQrSession(
    @Param('sessionId') sessionId: string,
    @Body() dto: QrChallengeDto,
  ) {
    return this.qrLogin.cancel(sessionId, dto.challenge);
  }

  @Public()
  // 注册更严格地限流，防刷
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @ApiOperation({ summary: '注册新账号' })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '登录' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, req);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '用 refresh token 换取新令牌（旋转）' })
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.authService.refresh(dto.refreshToken, req.headers['user-agent']);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '登出，吊销 refresh token' })
  async logout(@Body() dto: RefreshDto) {
    await this.authService.logout(dto.refreshToken);
    return { loggedOut: true };
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: '获取当前登录用户信息' })
  me(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user.userId);
  }

  @ApiBearerAuth()
  @Patch('profile')
  @ApiOperation({ summary: '更新个人资料（昵称/头像/签名）' })
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(user.userId, dto);
  }

  @ApiBearerAuth()
  @Put('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '修改密码' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ) {
    await this.authService.changePassword(
      user.userId,
      dto.oldPassword,
      dto.newPassword,
    );
    return { ok: true };
  }
}
