import { MigrationInterface, QueryRunner } from 'typeorm';
/** Prepared only. Do not apply until explicitly authorized; imports arrive in a later task. */
export class ProfessionalDirectoryOptions1799900002009 implements MigrationInterface {
  name = 'ProfessionalDirectoryOptions1799900002009';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE user_profiles.professional_directory_options (
   kind varchar(16) NOT NULL, option_key varchar(100) NOT NULL,
   label varchar(120) NOT NULL, value varchar(100) NOT NULL,
   sort_order integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true,
   CONSTRAINT "PK_professional_directory_options" PRIMARY KEY (kind,option_key),
   CONSTRAINT "CHK_directory_option_kind" CHECK (kind IN ('city','specialty')),
   CONSTRAINT "CHK_directory_option_text" CHECK (length(trim(option_key)) > 0 AND length(trim(label)) > 0 AND length(trim(value)) > 0 AND (kind <> 'specialty' OR length(value) <= 80) AND sort_order >= 0)
  )`);
    await q.query(
      `CREATE INDEX "IX_directory_option_read" ON user_profiles.professional_directory_options (kind,is_active,sort_order,option_key)`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE user_profiles.professional_directory_options');
  }
}
