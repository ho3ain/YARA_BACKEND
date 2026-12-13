import { CANONICAL_CARE_TASK_SEEDS, applyCareTaskSeed } from './care-task-seed';
import { CareTask } from '../entities/care-task.entity';
import type { Repository } from 'typeorm';

describe('CareTaskSeed', () => {
  it('contains valid canonical care task seed definitions', () => {
    expect(CANONICAL_CARE_TASK_SEEDS.length).toBeGreaterThanOrEqual(4);
    for (const seed of CANONICAL_CARE_TASK_SEEDS) {
      expect(seed.id).toBeDefined();
      expect(seed.patient_id).toBeDefined();
      expect(seed.title).toBeTruthy();
      expect(seed.task_type).toBeDefined();
      expect(seed.due_at).toBeInstanceOf(Date);
    }
  });

  it('idempotently inserts and updates seed rows', async () => {
    const mockRepo: Partial<Repository<CareTask>> = {
      findOne: jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'exists' }),
      create: jest.fn().mockImplementation((val) => val),
      save: jest.fn().mockImplementation((val) => Promise.resolve(val)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const result = await applyCareTaskSeed(
      mockRepo as Repository<CareTask>,
      CANONICAL_CARE_TASK_SEEDS.slice(0, 2),
    );

    expect(result.inserted).toBe(1);
    expect(result.updated).toBe(1);
  });
});
