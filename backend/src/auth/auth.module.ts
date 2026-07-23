import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { AuditModule } from '../audit/audit.module';
import { QrLoginService } from './qr-login.service';
import { MailService } from './mail.service';
import { PasswordResetService } from './password-reset.service';
import { EmailVerificationService } from './email-verification.service';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    // secret/过期时间在签发时按 token 类型显式传入，这里仅注册模块
    JwtModule.register({}),
    AuditModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, QrLoginService, PasswordResetService, EmailVerificationService, MailService, JwtStrategy],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
