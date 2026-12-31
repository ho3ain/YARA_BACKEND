import { RequestMethod, UnauthorizedException, Type } from '@nestjs/common';
import { Provider } from '@nestjs/common/interfaces';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { CommunityModule } from './community.module';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { OptionalJwtAccessGuard } from '../auth/guards/optional-jwt-access.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { PermissionsService } from '../auth/services/permissions.service';

type ControllerType = Type<any> & {
  prototype: Record<string, unknown>;
};

function serviceStub(token: Type<any>) {
  return new Proxy(
    {},
    {
      get: (_target, property) => {
        if (property === 'then') return undefined;
        return () =>
          Promise.resolve({ service: token.name, method: String(property) });
      },
    },
  );
}

describe('Community HTTP route precedence and admin guards', () => {
  let app: any;
  let controllers: ControllerType[];
  const permissions = { loadForUser: jest.fn().mockResolvedValue([]) };

  beforeAll(async () => {
    // Use the module's own controller array, not a copied order in this test.
    controllers = Reflect.getMetadata('controllers', CommunityModule) as ControllerType[];
    expect(controllers.length).toBeGreaterThanOrEqual(3);

    const tokens = new Set<unknown>();
    for (const controller of controllers) {
      const params = Reflect.getMetadata('design:paramtypes', controller) ?? [];
      for (const token of params) tokens.add(token);
    }
    const providers: Provider[] = [
      ...[...tokens]
        .filter((token): token is Type<any> => typeof token === 'function')
        .map((token) => ({ provide: token, useValue: serviceStub(token) })),
      { provide: PermissionsService, useValue: permissions },
    ];

    const optionalAllow = {
      canActivate: (context: any) => {
        context.switchToHttp().getRequest().user = {
          user_id: 'patient-1',
          sub: 'patient-1',
          role: 'admin',
        };
        return true;
      },
    };
    const authenticated = {
      canActivate: (context: any) => {
        const req = context.switchToHttp().getRequest();
        const role = req.headers['x-test-role'];
        if (!role) throw new UnauthorizedException();
        req.user = { user_id: 'patient-1', sub: 'patient-1', role };
        return true;
      },
    };
    let builder = Test.createTestingModule({ controllers, providers });
    builder = builder.overrideGuard(JwtAccessGuard).useValue(authenticated);
    builder = builder.overrideGuard(OptionalJwtAccessGuard).useValue(optionalAllow);
    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    permissions.loadForUser.mockReset().mockResolvedValue([]);
  });

  it.each([
    ['/community/search', 'CommunitySearchService', 'universalSearch'],
    ['/community/hashtags', 'CommunityHashtagsService', 'listHashtags'],
    ['/community/topics', 'CommunityTopicsService', 'listTopics'],
    ['/community/topics/search', 'CommunityTopicsService', 'listTopics'],
  ])('GET %s reaches the static handler instead of :communityId', async (path, service, method) => {
    const response = await request(app.getHttpServer()).get(path).query({ q: 'heart' });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ service, method });
  });

  it('enforces admin authentication, role, and live permission checks over HTTP', async () => {
    const path = '/admin/community/moderation-actions';
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer())
      .get(path)
      .set('x-test-role', 'patient')
      .expect(403);
    await request(app.getHttpServer())
      .get(path)
      .set('x-test-role', 'admin')
      .expect(403);

    permissions.loadForUser.mockResolvedValue(['community.admin']);
    const allowed = await request(app.getHttpServer())
      .get(path)
      .set('x-test-role', 'admin');
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({
      service: 'CommunityModerationService',
      method: 'listActions',
    });
  });

  it('keeps admin routes behind JWT, role, and permission guards', () => {
    const admin = controllers.find((controller) => controller.name === 'CommunityAdminController');
    expect(admin).toBeDefined();
    const handler = admin!.prototype.listModerationActions as object;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('moderation-actions');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['admin', 'super_admin']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['community.admin']);
    const guards = (Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as Array<{
      name?: string;
    }>;
    expect(guards.map((guard) => guard.name)).toEqual(
      expect.arrayContaining(['JwtAccessGuard', 'RolesGuard', 'PermissionGuard']),
    );
  });
});
