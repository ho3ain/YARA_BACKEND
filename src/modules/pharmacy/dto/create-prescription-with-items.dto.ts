import { IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CreatePrescriptionDto } from './create-prescription.dto';
import { CreatePrescriptionItemDto } from './create-prescription-item.dto';

export class CreatePrescriptionWithItemsDto extends CreatePrescriptionDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePrescriptionItemDto)
  items: CreatePrescriptionItemDto[];
}
