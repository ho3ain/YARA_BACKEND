import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshTokenDto {
  @IsNotEmpty({ message: 'Refresh token الزامی است' })
  @IsString()
  refresh_token: string;
}
