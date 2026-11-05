import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ListCareTasksQueryDto } from './list-care-tasks-query.dto';

/**
 * Query strings arrive as strings; the global ValidationPipe runs with
 * `transform: true`, so numeric pagination fields must convert via @Type —
 * without it every `?limit=100` (which the app always sends) failed
 * validation with "limit must not be less than 1".
 */
describe('ListCareTasksQueryDto pagination coercion', () => {
  it('accepts limit/page sent as query strings', async () => {
    const dto = plainToInstance(ListCareTasksQueryDto, {
      patient_id: '5458889a-c94b-4cb1-b6c0-265d6dbe8842',
      page: '1',
      limit: '100',
    });
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(100);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('still rejects page/limit below 1 after coercion', async () => {
    const dto = plainToInstance(ListCareTasksQueryDto, { limit: '0' });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toContain('limit');
  });
});
