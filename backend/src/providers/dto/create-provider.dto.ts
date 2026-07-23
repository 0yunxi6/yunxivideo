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

export class CreateProviderDto {
  @ApiProperty({ example: '示例资源站' })
  @IsString()
  @MaxLength(60)
  name!: string;

  @ApiProperty({
    example: 'https://example.com/api.php/provide/vod/',
    description: '采集 API 基础地址（MacCMS/苹果CMS 格式）',
  })
  @IsUrl(
    { require_protocol: true, protocols: ['http', 'https'] },
    { message: 'apiUrl 必须是 http/https 链接' },
  )
  @MaxLength(500)
  apiUrl!: string;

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
