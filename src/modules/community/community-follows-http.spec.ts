import { INestApplication, Type } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { Server } from 'node:http';

import { User } from '../../entities/auth/user.entity';
import { JwtAccessStrategy } from '../auth/strategies/jwt-access.strategy';
import { CommunityFeedController } from './community-feed.controller';
import { CommunityPublishersService } from './services/community-publishers.service';
import { ProviderFollowService } from './services/provider-follow.service';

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

describe('Community follows HTTP/JWT contract', () => {
  const secret = 'community-follows-http-test-secret';
  const patientId = 'patient-1';
  const previousSecret = process.env.JWT_ACCESS_SECRET;
  const users = {
    findOne: jest.fn().mockResolvedValue({
      user_id: patientId,
      status: 'active',
      role: 'patient',
      password_changed_at: null,
    }),
  };
  const publishers = {
    getFollowedPublishers: jest.fn(),
  };
  const followService = {
    getFollowedProviders: jest.fn(),
  };
  let app: INestApplication<Server>;
  let token: string;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = secret;
    const parameterTypes = (Reflect.getMetadata(
      'design:paramtypes',
      CommunityFeedController,
    ) ?? []) as Type<any>[];
    const providers = parameterTypes
      .filter((tokenType) => typeof tokenType === 'function')
      .map((tokenType) => ({
        provide: tokenType,
        useValue:
          tokenType === CommunityPublishersService
            ? publishers
            : tokenType === ProviderFollowService
              ? followService
              : serviceStub(tokenType),
      }));

    const moduleRef = await Test.createTestingModule({
      controllers: [CommunityFeedController],
      providers: [
        ...providers,
        JwtAccessStrategy,
        { provide: getRepositoryToken(User), useValue: users },
      ],
    }).compile();
    app = moduleRef.createNestApplication<INestApplication<Server>>({
      logger: false,
    });
    await app.init();
    token = new JwtService({ secret }).sign({
      sub: patientId,
      role: 'patient',
    });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    if (previousSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = previousSecret;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    publishers.getFollowedPublishers.mockResolvedValue([]);
    followService.getFollowedProviders.mockResolvedValue([]);
  });

  it('returns an empty collection to guests without querying private follow stores', async () => {
    const response = await request(app.getHttpServer())
      .get('/community/my/follows')
      .expect(200);
    expect(response.body).toEqual({
      items: [],
      followed_publisher_ids: [],
    });
    expect(followService.getFollowedProviders).not.toHaveBeenCalled();
    expect(publishers.getFollowedPublishers).not.toHaveBeenCalled();
  });

  it('treats an invalid optional token as a guest rather than leaking private rows', async () => {
    const response = await request(app.getHttpServer())
      .get('/community/my/follows')
      .auth('not-a-valid-access-token', { type: 'bearer' })
      .expect(200);
    expect(response.body).toEqual({
      items: [],
      followed_publisher_ids: [],
    });
    expect(followService.getFollowedProviders).not.toHaveBeenCalled();
    expect(publishers.getFollowedPublishers).not.toHaveBeenCalled();
  });

  it('returns detailed provider rows and legacy publisher ids for the JWT subject', async () => {
    const items = [
      {
        follow_id: 'follow-1',
        provider_user_id: 'doctor-1',
        follower_user_id: patientId,
        created_at: '2026-12-01T08:00:00.000Z',
        first_name: 'Ada',
        last_name: 'Lovelace',
        title: 'Dr.',
        specialty: 'Cardiology',
        community_id: 'community-1',
      },
    ];
    followService.getFollowedProviders.mockResolvedValue(items);
    publishers.getFollowedPublishers.mockResolvedValue(['legacy-publisher-1']);

    const response = await request(app.getHttpServer())
      .get('/community/my/follows')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(response.body).toEqual({
      items,
      followed_publisher_ids: ['legacy-publisher-1'],
    });
    expect(followService.getFollowedProviders).toHaveBeenCalledWith(patientId);
    expect(publishers.getFollowedPublishers).toHaveBeenCalledWith(patientId);
  });
});
