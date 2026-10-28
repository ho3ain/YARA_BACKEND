import { Routine } from '../../../entities/routine/routine.entity';
import { RoutineSchedulerService } from './routine-scheduler.service';
import { ScheduleResolverService } from './schedule-resolver.service';
import { TimelineBuilderService } from './timeline-builder.service';

function routine(
  id: string,
  startDate: string | null,
  endDate: string | null,
): Routine {
  return {
    id,
    timezone: 'UTC',
    start_date: startDate ? new Date(startDate) : null,
    end_date: endDate ? new Date(endDate) : null,
    blocks: [
      {
        id: `${id}-block`,
        items: [
          {
            id: `${id}-item`,
            item_type: 'custom',
            reference_id: null,
            schedule_type: 'fixed_time',
            schedule_config: { time: '08:00' },
            instructions: null,
          },
        ],
      },
    ],
  } as unknown as Routine;
}

describe('RoutineSchedulerService date bounds', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not place routine items before start_date or after end_date', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-28T12:00:00Z'));

    const routines = [
      routine('future', '2026-10-29T00:00:00Z', null),
      routine('starts-today', '2026-10-28T00:00:00Z', null),
      routine('ended', '2026-10-01T00:00:00Z', '2026-10-27T00:00:00Z'),
    ];
    const queryBuilder = {
      leftJoinAndSelect: jest.fn(),
      where: jest.fn(),
      andWhere: jest.fn(),
      getMany: jest.fn().mockResolvedValue(routines),
    };
    queryBuilder.leftJoinAndSelect.mockReturnValue(queryBuilder);
    queryBuilder.where.mockReturnValue(queryBuilder);
    queryBuilder.andWhere.mockReturnValue(queryBuilder);

    const scheduledAt = new Date('2026-10-28T08:00:00Z');
    const service = new RoutineSchedulerService(
      {
        createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      } as never,
      {
        resolve: jest.fn().mockReturnValue([scheduledAt]),
      } as unknown as ScheduleResolverService,
      {
        build: jest.fn((items: unknown[]) => items),
      } as unknown as TimelineBuilderService,
    );

    const timeline = await service.buildTodayTimeline('user-1');

    expect(timeline.map((item) => item.routine_id)).toEqual(['starts-today']);
  });
});
