import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'yunxi', description: '用户名或邮箱' })
  @IsString()
  @MinLength(2)
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Passw0rd!' })
  @IsString()
  @MinLength(6)
  @MaxLength(72)
  password!: string;
}
