import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateProfileDto {
  @ApiProperty({ required: false, example: '云栖用户' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  displayName?: string;

  @ApiProperty({ required: false, description: '头像 URL 或 data URI' })
  @IsOptional()
  @IsString()
  @MaxLength(500_000) // 允许内联 data URI 的小头像
  avatar?: string;

  @ApiProperty({ required: false, example: '热爱观影' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bio?: string;
}
