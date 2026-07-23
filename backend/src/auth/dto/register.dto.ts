import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Passw0rd!', minLength: 8 })
  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(72, { message: '密码不超过 72 位' })
  @Matches(/[A-Za-z]/, { message: '密码需包含字母' })
  @Matches(/\d/, { message: '密码需包含数字' })
  password!: string;

  @ApiProperty({ required: false, example: '茉灵' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  displayName?: string;
}
