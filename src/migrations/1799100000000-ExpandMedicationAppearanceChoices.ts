import { MigrationInterface, QueryRunner } from 'typeorm';

/** Expand the original allowlist without changing any existing stored choice. */
export class ExpandMedicationAppearanceChoices1799100000000 implements MigrationInterface {
  name = 'ExpandMedicationAppearanceChoices1799100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE medication.patient_medications
      DROP CONSTRAINT "CHK_medication_appearance_icon",
      DROP CONSTRAINT "CHK_medication_appearance_color",
      ADD CONSTRAINT "CHK_medication_appearance_icon" CHECK
        (appearance_icon IS NULL OR appearance_icon IN ('Pill', 'Syringe', 'TubeLotion', 'Droplet', 'SprayCan', 'FlaskConical', 'Package', 'form_spray', 'form_dropper', 'form_nasal', 'form_drops', 'form_bottle', 'form_cup', 'form_spoon', 'form_inhaler', 'form_disc', 'tablet_capsule', 'tablet_round', 'tablet_oval', 'tablet_oblong', 'tablet_rectangle', 'tablet_teardrop', 'tablet_half', 'tablet_diamond', 'tablet_heart', 'tablet_double', 'tablet_bean', 'tablet_triangle', 'tablet_square', 'tablet_hexagon', 'tablet_shield', 'tablet_trapezoid', 'tablet_pentagon', 'tablet_gem', 'tablet_house', 'tablet_octagon', 'tablet_polygon', 'tablet_long_octagon', 'tablet_effervescent', 'tablet_star', 'tablet_bear', 'capsule_plain', 'capsule_beads', 'capsule_softgel', 'injection_syringe', 'injection_ampoule', 'injection_vial', 'topical_tube', 'topical_cream', 'topical_jar', 'powder_heap', 'powder_spoon', 'powder_granules', 'powder_sachet', 'device_strip', 'device_iud', 'device_ring', 'device_suppository', 'device_drops', 'other_round', 'other_square', 'other_tea', 'other_leaf')),
      ADD CONSTRAINT "CHK_medication_appearance_color" CHECK
        (appearance_color IS NULL OR appearance_color IN ('mint', 'sky', 'peach', 'lavender', 'sand', 'face', 'no_color', 'white', 'cream', 'burgundy', 'red', 'fuchsia', 'rose', 'coral', 'orange', 'yellow', 'mustard', 'light_green', 'green', 'turquoise', 'teal', 'light_blue', 'blue', 'lilac', 'violet', 'brown', 'grey', 'graphite'))`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Never discard a user's new choice during rollback. An operator must
    // migrate those values explicitly before reverting to the old allowlist.
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM medication.patient_medications WHERE
        (appearance_icon IS NOT NULL AND appearance_icon NOT IN ('Pill', 'Syringe', 'TubeLotion', 'Droplet', 'SprayCan', 'FlaskConical', 'Package')) OR
        (appearance_color IS NOT NULL AND appearance_color NOT IN ('mint', 'sky', 'peach', 'lavender', 'sand', 'face')))
      THEN RAISE EXCEPTION 'Cannot revert medication appearance: new choices are in use';
      END IF;
    END $$`);
    await queryRunner.query(`ALTER TABLE medication.patient_medications
      DROP CONSTRAINT "CHK_medication_appearance_icon",
      DROP CONSTRAINT "CHK_medication_appearance_color",
      ADD CONSTRAINT "CHK_medication_appearance_icon" CHECK
        (appearance_icon IS NULL OR appearance_icon IN ('Pill', 'Syringe', 'TubeLotion', 'Droplet', 'SprayCan', 'FlaskConical', 'Package')),
      ADD CONSTRAINT "CHK_medication_appearance_color" CHECK
        (appearance_color IS NULL OR appearance_color IN ('mint', 'sky', 'peach', 'lavender', 'sand', 'face'))`);
  }
}
