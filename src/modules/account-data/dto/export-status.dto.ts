import { ApiProperty } from '@nestjs/swagger';

/**
 * Everything the export screens are allowed to know. The client renders these
 * numbers verbatim — it must not compute a limit or a remaining count itself,
 * which is the difference between a real quota and a cosmetic one.
 */
export class ExportStatusDto {
  @ApiProperty({ enum: ['account', 'device'] })
  identity!: 'account' | 'device';

  @ApiProperty({ example: 1 })
  used!: number;

  @ApiProperty({ example: 3 })
  limit!: number;

  @ApiProperty({ example: 2 })
  remaining!: number;

  @ApiProperty()
  allowed!: boolean;

  @ApiProperty({
    enum: ['ok', 'limit_reached', 'cooldown', 'ip_throttled', 'no_data'],
    description:
      'Why `allowed` is false. `no_data` is only set when the caller has no rows at all.',
  })
  reason!: 'ok' | 'limit_reached' | 'cooldown' | 'ip_throttled' | 'no_data';

  @ApiProperty({
    nullable: true,
    description: 'ISO instant after which a new request may be attempted.',
  })
  retry_after!: string | null;

  @ApiProperty({
    description:
      'True for an unregistered installation that spent its allowance: the only way forward is an account.',
  })
  requires_registration!: boolean;
}
