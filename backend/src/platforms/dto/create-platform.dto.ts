import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsHexColor,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePlatformDto {
  @ApiProperty({ example: '腾讯视频' })
  @IsString()
  @MaxLength(60)
  name!: string;

  @ApiProperty({ example: 'v.qq.com', description: '平台域名（用于识别与 SSRF 白名单）' })
  @IsString()
  @MaxLength(120)
  @Matches(/^[a-z0-9.-]+$/i, { message: 'domain 只能包含字母、数字、点和连字符' })
  domain!: string;

  @ApiProperty({ required: false, example: '#00d084' })
  @IsOptional()
  @IsHexColor({ message: 'color 必须是十六进制颜色' })
  color?: string;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}
