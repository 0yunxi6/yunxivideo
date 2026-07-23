import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateSourceDto {
  @ApiProperty({ example: '默认A' })
  @IsString()
  @MaxLength(60)
  name!: string;

  @ApiProperty({
    example: 'https://json.fongmi.cc/web?url=',
    description: '解析源 URL 前缀，前端拼接编码后的视频链接',
  })
  @IsUrl(
    { require_protocol: true, protocols: ['http', 'https'] },
    { message: 'urlPrefix 必须是 http/https 链接' },
  )
  @MaxLength(500)
  urlPrefix!: string;

  @ApiProperty({ required: false, example: '稳' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  badge?: string;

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
