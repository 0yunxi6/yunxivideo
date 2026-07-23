import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';

export class RequestEmailVerificationDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(254)
  email!: string;
}

export class ConfirmEmailVerificationDto extends RequestEmailVerificationDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6, { message: '验证码必须为 6 位' })
  code!: string;
}
