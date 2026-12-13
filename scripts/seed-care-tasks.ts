/**
 * Seed Shared Care Tasks (`care_tasks`) for test accounts.
 *
 * Usage:
 *   npm run seed:care-tasks
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from '../src/data-source';
import { CareTask } from '../src/modules/care-task/entities/care-task.entity';
import { Patient } from '../src/entities/user-profiles/patient.entity';
import { User } from '../src/entities/auth/user.entity';
import {
  CANONICAL_CARE_TASK_SEEDS,
  applyCareTaskSeed,
} from '../src/modules/care-task/seeds/care-task-seed';

async function run(): Promise<void> {
  console.log('🌱 Connecting to database for Care Tasks seed...');
  const dataSource = new DataSource(dataSourceOptions);
  await dataSource.initialize();

  try {
    const taskRepo = dataSource.getRepository(CareTask);
    const patientRepo = dataSource.getRepository(Patient);
    const userRepo = dataSource.getRepository(User);

    // Look for first existing patient and caregiver in database if default UUIDs are not present
    const firstPatient = await patientRepo.findOne({ where: {} });
    const users = await userRepo.find({ take: 5 });

    let seeds = CANONICAL_CARE_TASK_SEEDS;

    if (firstPatient && users.length >= 2) {
      console.log(`📌 Binding care tasks to active DB patient: ${firstPatient.patient_id}`);
      seeds = CANONICAL_CARE_TASK_SEEDS.map((seed, idx) => ({
        ...seed,
        patient_id: firstPatient.patient_id,
        created_by_user_id: users[0].id,
        assigned_to_user_id: idx % 2 === 0 ? users[0].id : users[1].id,
      }));
    }

    const { inserted, updated } = await applyCareTaskSeed(taskRepo, seeds);
    console.log(`✅ Care Tasks Seed completed: ${inserted} inserted, ${updated} updated.`);
  } catch (error) {
    console.error('❌ Failed to seed care tasks:', error);
    process.exitCode = 1;
  } finally {
    await dataSource.destroy();
  }
}

run();
