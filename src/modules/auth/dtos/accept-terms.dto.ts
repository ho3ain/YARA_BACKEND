import { IsString, IsNotEmpty } from 'class-validator';

export class AcceptTermsDto {
  @IsString()
  @IsNotEmpty()
  readonly termsVersion: string;
}
