import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

/**
 * SetTemplateFavoriteDto — explicit favorite state (§11 of the P1 list, §19).
 *
 * A boolean setter rather than a blind toggle: the UI shows a star state, so
 * the request states the intended value and a double-click cannot flip it into
 * the wrong state. Favorites are always user-controlled — never inferred from
 * usage or from anything clinical.
 */
export class SetTemplateFavoriteDto {
  @ApiProperty({ description: 'Desired favorite state', example: true })
  @IsBoolean()
  is_favorite: boolean;
}
