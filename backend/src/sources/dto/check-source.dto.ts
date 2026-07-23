import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsUrl, MaxLength } from 'class-validator';

export class CheckSourceDto {
  @ApiProperty({
    required: false,
    example: 'https://v.qq.com/',
    description: '用于拼接解析源的测试视频地址；不传则使用默认公开地址。',
  })
  @IsOptional()
  @IsUrl(
    { require_protocol: true, protocols: ['http', 'https'] },
    { message: 'testUrl 必须是 http/https 链接' },
  )
  @MaxLength(500)
  testUrl?: string;
}
