import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * POST /account/data/erase body — the confirmation contract.
 *
 * Three independent proofs, any one of which is deliberately not enough:
 *   - `confirm_text` must equal the exact phrase the UI showed the user
 *     (`ERASE_CONFIRM_PHRASE`), so the mutation cannot be reached by a stray
 *     "yes" from another dialog;
 *   - the caller must have authenticated moments ago, either with the account
 *     password or with the email challenge verifier — an unlocked phone left on
 *     a table has neither;
 *   - `scope` is fixed by the server, not chosen by the client.
 */
export const ERASE_CONFIRM_PHRASE = 'حذف دائمی اطلاعات من';

export class EraseAccountDataDto {
  @ApiProperty({ example: ERASE_CONFIRM_PHRASE })
  @IsString()
  @MaxLength(120)
  confirm_text!: string;

  @ApiPropertyOptional({
    description: 'Account password, when the account has one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;

  @ApiPropertyOptional({
    description:
      'One-time verifier from the email challenge, for password-less accounts.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  challenge_verifier?: string;
}
