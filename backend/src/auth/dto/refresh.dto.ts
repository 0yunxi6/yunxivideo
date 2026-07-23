import { ApiProperty } from '@nestjs/swagger';
import { IsJWT } from 'class-validator';

export class RefreshDto {
  @ApiProperty({ description: 'refresh token' })
  @IsJWT({ message: 'refreshToken 格式不正确' })
  refreshToken!: string;
}
