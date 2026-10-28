import 'reflect-metadata';

import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import type { Server } from 'http';
import request from 'supertest';

import { UserRole } from '../../auth/enums/user-role.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { RoutineModule } from '../routine.module';
import { GetRoutineService } from '../services/get-routine.service';
import { RoutineSchedulerService } from '../services/routine-scheduler.service';
import { GetRoutineController } from './get-routine.controller';
import { GetTodayRoutineController } from './get-today-routine.controller';

const ACTOR: AuthenticatedUser = {
  sub: 'user-1',
  user_id: 'user-1',
  role: UserRole.PATIENT,
};

const getRoutineService = {
  execute: jest.fn((_actor: AuthenticatedUser, id: string) =>
    Promise.resolve({
      routine_id: id,
    }),
  ),
};

const schedulerService = {
  buildTodayTimeline: jest.fn(() => Promise.resolve({ timeline: 'today' })),
};

function productionControllerOrder() {
  const registered = Reflect.getMetadata('controllers', RoutineModule) as
    unknown[] | undefined;
  if (!registered) throw new Error('RoutineModule controllers not found');

  return registered.filter(
    (controller) =>
      controller === GetTodayRoutineController ||
      controller === GetRoutineController,
  ) as Array<typeof GetTodayRoutineController | typeof GetRoutineController>;
}

describe('Routine HTTP route precedence', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      controllers: productionControllerOrder(),
      providers: [
        { provide: GetRoutineService, useValue: getRoutineService },
        { provide: RoutineSchedulerService, useValue: schedulerService },
      ],
    })
      .overrideGuard(JwtAccessGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context
            .switchToHttp()
            .getRequest<{ user: AuthenticatedUser }>().user = ACTOR;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    await moduleRef?.close();
  });

  it('routes the literal today segment to the today timeline, not routine lookup', async () => {
    const response = await request(app.getHttpServer() as Server).get(
      '/routines/today',
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ timeline: 'today' });
    expect(schedulerService.buildTodayTimeline).toHaveBeenCalledWith('user-1');
    expect(getRoutineService.execute).not.toHaveBeenCalled();
  });

  it('still routes an ID segment to routine lookup', async () => {
    const response = await request(app.getHttpServer() as Server).get(
      '/routines/routine-123',
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ routine_id: 'routine-123' });
    expect(getRoutineService.execute).toHaveBeenCalledWith(
      ACTOR,
      'routine-123',
    );
  });
});
