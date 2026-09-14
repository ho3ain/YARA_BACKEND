import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({
    description: 'Whether email notifications are enabled',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  email_enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Whether push notifications are enabled',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  push_enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Whether SMS notifications are enabled',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  sms_enabled?: boolean;
  // ---- broadcast categories (SET-004) ----
  //
  // Four independent booleans, all optional: the client toggles one row at a
  // time. Turning these off must never affect treatment reminders — that rule is
  // enforced in `NotificationRoutingService`, not here, so a producer cannot
  // bypass it by sending a REMINDER with a category attached.

  @ApiPropertyOptional({ description: 'Product news and features category' })
  @IsOptional()
  @IsBoolean()
  category_product_news?: boolean;

  @ApiPropertyOptional({ description: 'Health tips category' })
  @IsOptional()
  @IsBoolean()
  category_health_tips?: boolean;

  @ApiPropertyOptional({ description: 'Rewards category' })
  @IsOptional()
  @IsBoolean()
  category_rewards?: boolean;

  @ApiPropertyOptional({ description: 'Offers and discounts category' })
  @IsOptional()
  @IsBoolean()
  category_offers?: boolean;

  // ---- reminder presentation (SET-003), device-visible but account-stored ----

  @ApiPropertyOptional({
    description:
      'Hide medication name: when true, reminder payloads must not name the treatment.',
  })
  @IsOptional()
  @IsBoolean()
  hide_medication_name?: boolean;

  @ApiPropertyOptional({ enum: ['large', 'standard', 'fullscreen'] })
  @IsOptional()
  @IsIn(['large', 'standard', 'fullscreen'])
  reminder_style?: 'large' | 'standard' | 'fullscreen';

  @ApiPropertyOptional({
    description:
      'Sound id known to the device (`default`, a bundled id, or `custom:<name>`).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(96)
  reminder_sound?: string;

  @ApiPropertyOptional({
    enum: [5, 10, 15, 20, 25],
    description:
      'Repeating nudge interval in minutes. `null` turns repetition off; any other value is rejected, so the client cannot invent an interval the scheduler would ignore.',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === null || value === '' ? null : Number(value),
  )
  @IsInt()
  @Min(5)
  @IsIn([5, 10, 15, 20, 25])
  repeat_interval_minutes?: number | null;
}
