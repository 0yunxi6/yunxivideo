import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({ example: 'OldPass123' })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  oldPassword!: string;

  @ApiProperty({ example: 'NewPass123' })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newPassword!: string;
}
