import { ApiProperty } from '@nestjs/swagger';

export class AdherenceReportDto {
  @ApiProperty({
    description: 'Number of doses taken (in period)',
    example: 24,
  })
  taken: number;

  @ApiProperty({
    description: 'Number of doses missed (in period)',
    example: 2,
  })
  missed: number;

  @ApiProperty({
    description: 'Number of doses taken late (in period)',
    example: 3,
  })
  late: number;

  @ApiProperty({
    description: 'Total expected doses in period',
    example: 30,
  })
  total: number;

  @ApiProperty({
    description: 'Adherence score (0-100)',
    example: 86,
    minimum: 0,
    maximum: 100,
  })
  score: number;
}
