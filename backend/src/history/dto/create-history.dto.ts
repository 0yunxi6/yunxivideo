import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class UpsertHistoryDto {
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

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  cover?: string;

  @ApiProperty({ required: false, description: '观看到的分集索引' })
  @IsOptional()
  @IsInt()
  @Min(0)
  episodeIndex?: number;

  @ApiProperty({ required: false, example: '第20集' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  episodeName?: string;

  @ApiProperty({ required: false, description: '播放进度（秒）' })
  @IsOptional()
  @IsInt()
  @Min(0)
  positionSec?: number;

  @ApiProperty({ required: false, description: '总时长（秒）' })
  @IsOptional()
  @IsInt()
  @Min(0)
  durationSec?: number;
}
