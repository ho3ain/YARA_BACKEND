import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/**
 * AddFavoriteMedicationDto — star a catalog medication (§19).
 *
 * The service validates the id against the real medication catalog before
 * inserting, so a favorite can never reference invented medication data.
 */
export class AddFavoriteMedicationDto {
  @ApiProperty({
    description: 'Medication (catalog) ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  medication_id: string;
}
