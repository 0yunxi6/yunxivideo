import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUrl, MaxLength } from 'class-validator';

export class ResolveDto {
  @ApiProperty({
    example: 'https://v.qq.com/x/cover/example.html',
    description: '原站视频播放页链接',
  })
  @IsUrl(
    { require_protocol: true, protocols: ['http', 'https'] },
    { message: '请输入完整的 http/https 视频链接' },
  )
  @MaxLength(2048)
  videoUrl!: string;

  @ApiProperty({ description: '解析源 ID' })
  @IsString()
  @MaxLength(40)
  sourceId!: string;
}
