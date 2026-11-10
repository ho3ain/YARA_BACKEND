import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DirectoryOption } from './directory-option.entity';
import { DirectoryOptionsController } from './directory-options.controller';
import { DirectoryOptionsService } from './directory-options.service';
import { ProfessionalPublicController } from './professional.controller';
import { ProfessionalService } from './professional.service';
describe('directory options HTTP contract (mock repository, no DB connection)', () => {
  let app: INestApplication<Server>;
  const findAndCount = jest.fn().mockResolvedValue([[], 0]);
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DirectoryOptionsController, ProfessionalPublicController],
      providers: [
        DirectoryOptionsService,
        {
          provide: getRepositoryToken(DirectoryOption),
          useValue: { findAndCount },
        },
        { provide: ProfessionalService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication<INestApplication<Server>>({
      logger: false,
    });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: false,
      }),
    );
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  it('resolves static options before :id and serializes defaults', async () => {
    const response = await request(app.getHttpServer())
      .get('/professionals/filter-options?kind=city')
      .expect(200);
    expect(response.body).toEqual({
      items: [],
      total: 0,
      page: 1,
      limit: 100,
      hasMore: false,
    });
  });
  it.each(['kind=city&page=0', 'kind=brand', 'kind=city&limit=101'])(
    'rejects unsupported input %s',
    async (query) => {
      await request(app.getHttpServer())
        .get('/professionals/filter-options?' + query)
        .expect(400);
    },
  );
  it('strips unknown fields like the production bootstrap without forwarding them to the repository', async () => {
    await request(app.getHttpServer())
      .get('/professionals/filter-options?kind=city&owner=private')
      .expect(200);
    expect(findAndCount).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { kind: 'city', is_active: true } }),
    );
  });
  it('has no unauthenticated write/import endpoint', async () => {
    await request(app.getHttpServer())
      .post('/professionals/filter-options')
      .send({ items: [] })
      .expect(404);
  });
});
