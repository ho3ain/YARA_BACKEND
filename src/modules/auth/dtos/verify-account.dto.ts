import { IsNotEmpty, IsString } from 'class-validator';

export class VerifyAccountDto {
  @IsNotEmpty({ message: 'توکن الزاماً باید وارد شود' })
  @IsString()
  token: string;
}
