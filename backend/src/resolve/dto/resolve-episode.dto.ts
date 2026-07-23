import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUrl, MaxLength, Min } from 'class-validator';

export class ResolveEpisodeDto {
  @ApiProperty({
    example: 'https://example.com/play/123.m3u8',
    description: '分集播放地址（m3u8/mp4 直链 或 原站页面链接）',
  })
  @IsUrl(
    { require_protocol: true, protocols: ['http', 'https'] },
    { message: '无效的播放地址' },
  )
  @MaxLength(2048)
  url!: string;

  @ApiProperty({ required: false, description: '指定解析源（原站页面时使用）' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sourceId?: string;

  @ApiProperty({ required: false, description: '影片标题，用于匹配官方平台地址' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @ApiProperty({ required: false, description: '分集名称，用于匹配官方平台单集地址' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  episodeName?: string;

  @ApiProperty({ required: false, description: '分集序号，0 开始' })
  @IsOptional()
  @IsInt()
  @Min(0)
  episodeIndex?: number;

  @ApiProperty({ required: false, description: '采集线路标识' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceFrom?: string;
}
