import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RequestPasswordResetDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(254)
  email!: string;
}

export class ConfirmPasswordResetDto extends RequestPasswordResetDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: '验证码应为 6 位数字' })
  code!: string;

  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(72)
  @Matches(/[A-Za-z]/, { message: '密码需包含字母' })
  @Matches(/\d/, { message: '密码需包含数字' })
  newPassword!: string;
}
