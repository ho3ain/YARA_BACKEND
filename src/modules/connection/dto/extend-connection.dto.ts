import { IsInt, Max, Min } from 'class-validator';

/** Body for POST /connections/{id}/extend — owner-only access extension. */
export class ExtendConnectionDto {
  @IsInt()
  @Min(1)
  @Max(365)
  duration_days!: number;
}
