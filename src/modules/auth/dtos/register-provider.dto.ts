import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { RegisterDto } from './register.dto';

export class RegisterProviderDto extends RegisterDto {
  @ApiProperty({ enum: ['doctor', 'pharmacist'] })
  @IsIn(['doctor', 'pharmacist'])
  provider_type: 'doctor' | 'pharmacist';
}
