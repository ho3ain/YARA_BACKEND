/** Real Nest routes + JWT/roles/live permissions + migrated PostgreSQL, no mocked repositories.
 * Run only against the explicitly named, local disposable database (see docs/api/PUBLIC-PROFESSIONALS.md).
 * It seeds synthetic professionals and exercises the new migration's down/up; NEVER use on staging/production.
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { DataSource } = require('typeorm');
const { Test } = require('@nestjs/testing');
const { ConfigModule } = require('@nestjs/config');
const { TypeOrmModule } = require('@nestjs/typeorm');
const { JwtService } = require('@nestjs/jwt');
const { ValidationPipe } = require('@nestjs/common');
const request = require('supertest');
const sharp = require('sharp');
const { dataSourceOptions } = require('../dist/src/data-source');
const {
  ProfessionalModule,
} = require('../dist/src/modules/public-professionals/professional.module');
const {
  PublicProfessional,
} = require('../dist/src/modules/public-professionals/professional.entity');
const {
  ProfessionalService,
} = require('../dist/src/modules/public-professionals/professional.service');
const { User } = require('../dist/src/entities/auth/user.entity');
const { Doctor } = require('../dist/src/entities/user-profiles/doctor.entity');
const {
  Pharmacist,
} = require('../dist/src/entities/user-profiles/pharmacist.entity');
const {
  PharmacistServiceProfile,
} = require('../dist/src/modules/pharmacist-services/entities/pharmacist.entity');
const {
  PublicProfessionalProfiles1799900002008,
} = require('../dist/src/migrations/1799900002008-PublicProfessionalProfiles');
if (
  process.env.DB_HOST !== '127.0.0.1' ||
  process.env.DB_NAME !== 'yara_care_test_public_professionals' ||
  process.env.NODE_ENV !== 'test' ||
  process.env.DB_SYNCHRONIZE !== 'false'
)
  throw new Error('Refusing non-disposable/non-local database');
process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET = randomBytes(32).toString('hex');
const options = {
  ...dataSourceOptions,
  logging: false,
  migrations: [],
  extra: { max: 5 },
};
const db = await new DataSource(options).initialize();
const checks = [];
let app;
const check = (label) => {
  checks.push(label);
  console.log(`PASS ${label}`);
};
try {
  assert.equal(
    (await db.query('SELECT current_database() AS name'))[0].name,
    'yara_care_test_public_professionals',
  );
  const resetRunner = db.createQueryRunner();
  await resetRunner.startTransaction();
  const resetMigration = new PublicProfessionalProfiles1799900002008();
  await resetMigration.down(resetRunner);
  await resetMigration.up(resetRunner);
  await resetRunner.commitTransaction();
  await resetRunner.release();
  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      TypeOrmModule.forRootAsync({
        useFactory: () => options,
        dataSourceFactory: async () => db,
      }),
      ProfessionalModule,
    ],
  }).compile();
  app = module.createNestApplication({ logger: false });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
  app.use('/professionals/me', require('express').json({ limit: '512kb' }));
  await app.init();
  const http = app.getHttpServer();
  const service = app.get(ProfessionalService);
  const jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });
  const users = {};
  const suffix = randomBytes(3).toString('hex');
  for (const [name, role] of [
    ['doctor', 'doctor'],
    ['otherDoctor', 'doctor'],
    ['pharmacist', 'pharmacist'],
    ['patient', 'patient'],
  ]) {
    const id = randomUUID();
    await db.getRepository(User).save(
      db.getRepository(User).create({
        user_id: id,
        role,
        phone_number: `0999${parseInt(suffix, 16)}${Object.keys(users).length}`,
        email: `${name}-${suffix}@example.invalid`,
        status: 'active',
      }),
    );
    users[name] = {
      id,
      token: jwt.sign({ sub: id, role }, { expiresIn: '1h' }),
    };
  }
  const auth = (name = 'doctor') => `Bearer ${users[name].token}`;
  const owner = (name = 'doctor') => ({
    sub: users[name].id,
    user_id: users[name].id,
    role: name === 'pharmacist' ? 'pharmacist' : 'doctor',
  });
  for (const name of ['doctor', 'otherDoctor'])
    await db.getRepository(Doctor).save(
      db.getRepository(Doctor).create({
        user_id: users[name].id,
        first_name: 'دادهٔ آزمایشی',
        last_name: name,
        license_number: `QA-${suffix}-${name}`,
        verification_status: name === 'doctor' ? 'APPROVED' : 'PENDING',
        verified_note: 'PRIVATE INTERNAL REVIEW NOTE',
      }),
    );
  const pharmacist = await db.getRepository(Pharmacist).save(
    db.getRepository(Pharmacist).create({
      user_id: users.pharmacist.id,
      first_name: 'داروساز',
      last_name: 'آزمایشی',
      license_number: `QA-${suffix}-PH`,
    }),
  );
  await db.getRepository(PharmacistServiceProfile).save(
    db.getRepository(PharmacistServiceProfile).create({
      provider_profile_id: randomUUID(),
      user_id: users.pharmacist.id,
      pharmacist_id: pharmacist.pharmacist_id,
      verification_status: 'verified',
      max_active_cases: 3,
      accepting_cases: false,
      specialties: ['PRIVATE ASSIGNMENT TOPIC'],
      settlement_metadata: { private: 'DO NOT EXPOSE' },
    }),
  );
  await request(http).get('/professionals/me').expect(401);
  await request(http)
    .patch('/professionals/me')
    .set('Authorization', auth('patient'))
    .send({ revision: 0, about: 'forbidden' })
    .expect(403);
  check('JWT required for owner routes; patient role forbidden');
  let me = (
    await request(http)
      .get('/professionals/me')
      .set('Authorization', auth())
      .expect(200)
  ).body;
  assert.equal(me.revision, 0);
  assert.equal(me.published, false);
  assert.equal(me.can_publish, true);
  me = (
    await request(http)
      .patch('/professionals/me')
      .set('Authorization', auth())
      .send({
        revision: 0,
        headline: 'معرفی آزمایشی پزشک',
        city: 'شهر آزمایشی',
        specialties: ['قلب'],
        skills: ['مهارت آزمایشی'],
        about: 'Public biography',
        experience: [
          {
            title: 'سابقهٔ آزمایشی',
            organization: 'مؤسسهٔ آزمایشی',
            period: '۱۴۰۰–۱۴۰۳',
            description: '',
          },
        ],
      })
      .expect(200)
  ).body;
  const id = me.id;
  await request(http).get(`/professionals/${id}`).expect(404);
  check('owner draft persists and is excluded from public detail');
  const before = await service.me(owner('otherDoctor'));
  await request(http)
    .patch('/professionals/me')
    .set('Authorization', auth('otherDoctor'))
    .send({ revision: before.revision, published: true })
    .expect(403);
  await request(http)
    .patch('/professionals/me')
    .set('Authorization', auth('otherDoctor'))
    .send({ revision: before.revision, about: 'Own draft only' })
    .expect(200);
  assert.equal((await service.me(owner())).about, 'Public biography');
  await request(http)
    .patch(`/professionals/${id}`)
    .set('Authorization', auth('otherDoctor'))
    .send({ revision: me.revision, about: 'Attack' })
    .expect(404);
  check(
    'unverified publication denied; another professional cannot edit the target profile',
  );
  const jpeg = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#176b64' },
  })
    .withMetadata({ exif: { IFD0: { Artist: 'private' } } })
    .jpeg()
    .toBuffer();
  for (const slot of ['avatar', 'banner'])
    me = (
      await request(http)
        .post(`/professionals/me/media/${slot}`)
        .set('Authorization', auth())
        .set('If-Match', String(me.revision))
        .attach('file', jpeg, {
          filename: 'untrusted-file-name.jpg',
          contentType: 'image/jpeg',
        })
        .expect(201)
    ).body;
  assert.ok(me.previews.avatar.startsWith('data:image/webp;base64,'));
  await request(http).get(`/professionals/${id}/media/avatar`).expect(404);
  assert.equal(me.about, 'Public biography');
  check('real multipart avatar/banner persist with private draft previews');
  await request(http)
    .post('/professionals/me/media/avatar')
    .set('Authorization', auth())
    .attach('file', Buffer.from('<svg></svg>'), {
      filename: 'fake.png',
      contentType: 'image/png',
    })
    .expect(400);
  await request(http)
    .post('/professionals/me/media/banner')
    .set('Authorization', auth())
    .attach('file', Buffer.alloc(3 * 1024 * 1024 + 1), {
      filename: 'large.jpg',
      contentType: 'image/jpeg',
    })
    .expect(413);
  await request(http)
    .post('/professionals/me/media/other')
    .set('Authorization', auth())
    .attach('file', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
    .expect(400);
  check('spoofed images, oversized multipart and unknown slots rejected');
  const fullEntry = {
    title: 'ر'.repeat(160),
    organization: 'س'.repeat(160),
    period: '۱'.repeat(80),
    description: 'م'.repeat(1000),
  };
  const maxCV = {
    revision: me.revision,
    experience: Array(15).fill(fullEntry),
    education: Array(15).fill(fullEntry),
    awards: Array(15).fill(fullEntry),
  };
  assert.ok(Buffer.byteLength(JSON.stringify(maxCV)) > 100 * 1024);
  me = (
    await request(http)
      .patch('/professionals/me')
      .set('Authorization', auth())
      .send(maxCV)
      .expect(200)
  ).body;
  check('maximum nested Persian CV fits the scoped 512 KB JSON budget');
  me = (
    await request(http)
      .patch('/professionals/me')
      .set('Authorization', auth())
      .send({ revision: me.revision, published: true })
      .expect(200)
  ).body;
  const detail = (await request(http).get(`/professionals/${id}`).expect(200))
    .body;
  assert.equal(detail.display_name, 'دادهٔ آزمایشی doctor');
  for (const key of [
    'owner_user_id',
    'user_id',
    'email',
    'phone_number',
    'verified_note',
    'verified_by',
    'settlement_metadata',
    'revision',
    'previews',
  ])
    assert.equal(detail[key], undefined);
  const image = await request(http)
    .get(`/professionals/${id}/media/banner`)
    .expect(200);
  assert.equal(image.headers['content-type'], 'image/webp');
  assert.equal(image.headers['cache-control'], 'private, no-store');
  assert.equal(image.headers['x-content-type-options'], 'nosniff');
  const meta = await sharp(image.body).metadata();
  assert.equal(meta.width, 1440);
  assert.equal(meta.height, 480);
  assert.equal(meta.exif, undefined);
  check(
    'published allowlisted detail and sanitized WebP bytes served without private identity/metadata',
  );
  const page = (
    await request(http)
      .get('/professionals')
      .query({
        role: 'doctor',
        specialty: 'قلب',
        city: 'شهر آزمایشی',
        q: 'doctor',
        page: 1,
        limit: 20,
      })
      .expect(200)
  ).body;
  assert.equal(page.total, 1);
  assert.equal(page.items[0].id, id);
  assert.equal(
    (
      await request(http)
        .get('/professionals')
        .query({ role: 'doctor', specialty: 'ناموجود' })
        .expect(200)
    ).body.total,
    0,
  );
  assert.equal(
    (await request(http).get('/professionals').query({ q: '%' }).expect(200))
      .body.total,
    0,
  );
  await request(http)
    .get('/professionals')
    .query({ role: 'patient' })
    .expect(400);
  await request(http)
    .get('/professionals')
    .query({ page: 0, limit: 200 })
    .expect(400);
  await request(http).get('/professionals/not-a-uuid').expect(400);
  check(
    'real joined directory filters, escaped wildcard, pagination and input validation',
  );
  await request(http)
    .patch('/professionals/me')
    .set('Authorization', auth())
    .send({ revision: 0, about: 'stale' })
    .expect(409);
  const results = await Promise.all(
    [1, 2].map((n) =>
      request(http)
        .patch('/professionals/me')
        .set('Authorization', auth())
        .send({ revision: me.revision, headline: `Concurrent ${n}` }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  check('real PostgreSQL locking rejects stale/concurrent lost updates');
  const roleGrant = await db.query(
    "DELETE FROM auth.role_permissions WHERE role = 'doctor' AND permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'professional.profile.manage') RETURNING *",
  );
  await request(http)
    .get('/professionals/me')
    .set('Authorization', auth())
    .expect(403);
  await db.query(
    'INSERT INTO auth.role_permissions(role, permission_id) VALUES($1, $2)',
    [roleGrant[0][0].role, roleGrant[0][0].permission_id],
  );
  check('permission revocation takes effect with the same JWT');
  me = await service.me(owner());
  await request(http)
    .patch('/professionals/me')
    .set('Authorization', auth())
    .send({ revision: me.revision, published: false })
    .expect(200);
  await request(http).get(`/professionals/${id}`).expect(404);
  await request(http).get(`/professionals/${id}/media/avatar`).expect(404);
  check('unpublication immediately cuts public profile and old media URL');
  me = await service.me(owner());
  await service.save(owner(), { revision: me.revision, published: true });
  await db.query(
    "UPDATE auth.users SET status = 'suspended' WHERE user_id = $1",
    [users.doctor.id],
  );
  await request(http).get(`/professionals/${id}`).expect(404);
  await request(http).get(`/professionals/${id}/media/avatar`).expect(404);
  await request(http)
    .get('/professionals/me')
    .set('Authorization', auth())
    .expect(401);
  await db.query("UPDATE auth.users SET status = 'active' WHERE user_id = $1", [
    users.doctor.id,
  ]);
  check(
    'account suspension revokes directory/detail/media and owner JWT access',
  );
  await db.query(
    'UPDATE user_profiles.doctors SET license_number = license_number || $1 WHERE user_id = $2',
    ['-CHANGED', users.doctor.id],
  );
  assert.equal(
    (await db.getRepository(Doctor).findOneBy({ user_id: users.doctor.id }))
      .verification_status,
    'PENDING',
  );
  await request(http).get(`/professionals/${id}`).expect(404);
  await request(http).get(`/professionals/${id}/media/avatar`).expect(404);
  check(
    'doctor identity substitution invalidates verification at the DB boundary',
  );
  let ph = (
    await request(http)
      .patch('/professionals/me')
      .set('Authorization', auth('pharmacist'))
      .send({ revision: 0, published: true, specialties: ['دارودرمانی'] })
      .expect(200)
  ).body;
  await request(http).get(`/professionals/${ph.id}`).expect(200);
  assert.equal(
    (
      await request(http)
        .get('/professionals')
        .query({ role: 'pharmacist' })
        .expect(200)
    ).body.items[0].id,
    ph.id,
  );
  await db.query(
    "UPDATE pharmacist_services.provider_profiles SET verification_status = 'suspended' WHERE user_id = $1",
    [users.pharmacist.id],
  );
  await request(http).get(`/professionals/${ph.id}`).expect(404);
  await db.query(
    "UPDATE pharmacist_services.provider_profiles SET verification_status = 'verified' WHERE user_id = $1",
    [users.pharmacist.id],
  );
  await db.query(
    'UPDATE user_profiles.pharmacists SET first_name = $1 WHERE user_id = $2',
    ['هویت تغییرکرده', users.pharmacist.id],
  );
  assert.equal(
    (
      await db
        .getRepository(PharmacistServiceProfile)
        .findOneBy({ user_id: users.pharmacist.id })
    ).verification_status,
    'pending',
  );
  await request(http).get(`/professionals/${ph.id}`).expect(404);
  check(
    'pharmacist uses provider verification, not pharmacy identity; suspension and identity changes revoke publication',
  );
  me = await service.me(owner());
  await service.setMedia(owner(), 'avatar', null, me.revision);
  assert.equal((await service.me(owner())).previews.avatar, undefined);
  assert.equal(
    (
      await db.query(
        'SELECT count(*)::int AS count FROM user_profiles.professional_media WHERE profile_id = $1 AND slot = $2',
        [id, 'avatar'],
      )
    )[0].count,
    0,
  );
  const audit = await db.query(
    "SELECT payload FROM audit.medical_audit_log WHERE entity_type = 'public_professional'",
  );
  assert.ok(audit.length >= 8);
  assert.ok(!JSON.stringify(audit).includes('Public biography'));
  check(
    'image removal deletes bytes; audit records actions/field names, not biography or image bytes',
  );
  const runner = db.createQueryRunner();
  const migration = new PublicProfessionalProfiles1799900002008();
  await runner.startTransaction();
  await migration.down(runner);
  await runner.commitTransaction();
  assert.equal(
    (
      await db.query(
        "SELECT to_regclass('user_profiles.public_professionals') AS table_name",
      )
    )[0].table_name,
    null,
  );
  await runner.startTransaction();
  await migration.up(runner);
  await runner.commitTransaction();
  await runner.release();
  const registered = db.entityMetadatas.some(
    (meta) => meta.target === PublicProfessional,
  );
  assert.equal(registered, true);
  check(
    'new migration down/up succeeds on the fully migrated schema; CLI/runtime entity is registered',
  );
  console.log(
    JSON.stringify(
      { passed: checks.length, database: 'isolated PostgreSQL 17', checks },
      null,
      2,
    ),
  );
} finally {
  if (app) await app.close();
  if (db.isInitialized) await db.destroy();
}
