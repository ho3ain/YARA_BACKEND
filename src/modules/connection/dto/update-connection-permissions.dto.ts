import { ArrayMinSize, IsArray, IsString } from 'class-validator';

/**
 * UpdateConnectionPermissionsDto — request body for PATCH /connections/{id}/permissions.
 */
export class UpdateConnectionPermissionsDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'At least one permission is required' })
  @IsString({ each: true })
  permissions!: string[];
}
