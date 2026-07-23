import { IsString, MaxLength, MinLength } from 'class-validator';

export class QrChallengeDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  challenge!: string;
}
