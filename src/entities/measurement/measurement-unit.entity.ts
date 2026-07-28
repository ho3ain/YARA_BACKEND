import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

@Entity({ schema: 'measurement', name: 'units' })
@Index(['code'], { unique: true })
export class MeasurementUnit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  code: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  symbol: string;

  /**
   * Example:
   * {
   *   baseUnit: "kg",
   *   multiplyFactor: 0.453592
   * }
   */
  @Column({ type: 'jsonb', nullable: true })
  conversion_meta: Record<string, any> | null;
}
