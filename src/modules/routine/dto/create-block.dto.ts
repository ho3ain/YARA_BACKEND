import { IsString, IsOptional, IsInt } from 'class-validator';

export class CreateBlockDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsInt()
  order_index?: number;
}
