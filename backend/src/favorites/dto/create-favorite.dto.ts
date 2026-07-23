import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateFavoriteDto {
  @ApiProperty({ description: '内容源 ID' })
  @IsString()
  @MaxLength(40)
  providerId!: string;

  @ApiProperty({ description: '该源内的影片 ID' })
  @IsString()
  @MaxLength(64)
  vodId!: string;

  @ApiProperty({ example: '庆余年' })
  @IsString()
  @MaxLength(120)
  title!: string;

  @ApiProperty({ required: false, description: '封面图地址' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  cover?: string;

  @ApiProperty({ required: false, example: '更新至20集' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  remarks?: string;
}
