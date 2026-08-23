import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export interface MeasurementUnitConversionMeta {
  /** Canonical base unit code, e.g. kg. Legacy `baseUnit` is also accepted. */
  base_unit_code?: string;
  baseUnit?: string;
  /** raw × factor + offset = base value */
  multiply_factor?: number;
  multiplyFactor?: number;
  add_offset?: number;
  addOffset?: number;
}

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

  @Column({ type: 'jsonb', nullable: true })
  conversion_meta: MeasurementUnitConversionMeta | null;
}
