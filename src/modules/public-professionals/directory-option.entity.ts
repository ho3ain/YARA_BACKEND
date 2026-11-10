import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
export type DirectoryOptionKind = 'city' | 'specialty';
/** Controlled reference data, NOT a claim that a provider has a certified specialty. No seed data. */
@Entity({ schema: 'user_profiles', name: 'professional_directory_options' })
@Check('CHK_directory_option_kind', "kind IN ('city', 'specialty')")
@Check(
  'CHK_directory_option_text',
  "length(trim(option_key)) > 0 AND length(trim(label)) > 0 AND length(trim(value)) > 0 AND (kind <> 'specialty' OR length(value) <= 80) AND sort_order >= 0",
)
@Index('IX_directory_option_read', [
  'kind',
  'is_active',
  'sort_order',
  'option_key',
])
export class DirectoryOption {
  @PrimaryColumn({
    type: 'varchar',
    length: 16,
    primaryKeyConstraintName: 'PK_professional_directory_options',
  })
  kind: DirectoryOptionKind;
  @PrimaryColumn({
    type: 'varchar',
    length: 100,
    primaryKeyConstraintName: 'PK_professional_directory_options',
  })
  option_key: string;
  @Column({ type: 'varchar', length: 120 }) label: string;
  @Column({ type: 'varchar', length: 100 }) value: string;
  @Column({ type: 'int', default: 0 }) sort_order: number;
  @Column({ type: 'boolean', default: true }) is_active: boolean;
}
