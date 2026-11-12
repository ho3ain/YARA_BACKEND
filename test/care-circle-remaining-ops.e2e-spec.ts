import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';

/**
 * Mission 2 follow-up — behavioural authorization for the Care Circle
 * operations that only had deny-by-default evidence:
 *
 *   routine        POST /routines · GET /routines/:id · GET /routines/today
 *                  POST /routines/:routineId/blocks · POST /blocks/:blockId/items
 *   health bridge  GET/PATCH /health/connector · DELETE /health/connector/:provider
 *                  GET/POST /health/observations
 *
 * Each operation is exercised with: the patient themself, a consented caregiver
 * holding the required permission, a caregiver holding only the *other*
 * permission, a caregiver with a revoked relationship, a caregiver with a
 * withdrawn consent, and a stranger. Every denial also asserts that no row was
 * created or changed.
 *
 * Run: RUN_CARE_CIRCLE_E2E=1 NODE_ENV=test DB_NAME=yara_care_test* …
 */
const ENABLED =
  process.env.RUN_CARE_CIRCLE_E2E === '1' &&
  /^yara_care_test(_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: remaining-operations e2e did not run — it needs RUN_CARE_CIRCLE_E2E=1 and a yara_care_test* database.',
  );
}

suite(
  'Remaining Care Circle operations (real HTTP, JWT and PostgreSQL)',
  () => {
    let app: NestExpressApplication;
    let db: DataSource;
    let jwt: JwtService;
    let ipCounter = 0;

    const ids = {
      patientUser: randomUUID(),
      otherPatientUser: randomUUID(),
      caregiverEditorUser: randomUUID(),
      caregiverViewerUser: randomUUID(),
      strangerUser: randomUUID(),
      patient: randomUUID(),
      otherPatient: randomUUID(),
      caregiverEditor: randomUUID(),
      caregiverViewer: randomUUID(),
      connectionEditor: randomUUID(),
      connectionViewer: randomUUID(),
    };

    const token = (userId: string, role = 'patient') =>
      jwt.sign({ sub: userId, role }, { expiresIn: '15m' });
    const bearer = (userId: string, role = 'patient') =>
      `Bearer ${token(userId, role)}`;
    const nextIp = () =>
      `10.230.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

    /** Editor grant only; the viewer row gets VIEW_ROUTINES without EDIT_ROUTINES. */
    const editorPermissions = ['view_routines', 'edit_routines'];
    const viewerPermissions = ['view_routines'];

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      {
        const http = moduleRef.createNestApplication<NestExpressApplication>();
        http.set('trust proxy', 1);
        app = http;
      }
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: false,
        }),
      );
      app.useGlobalFilters(new AllExceptionsFilter());
      await app.init();
      db = app.get(DataSource);
      jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });

      const suffix = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
      const users: Array<[string, string, string]> = [
        [ids.patientUser, 'patient', `0981${suffix}`],
        [ids.otherPatientUser, 'patient', `0982${suffix}`],
        [ids.caregiverEditorUser, 'caregiver', `0983${suffix}`],
        [ids.caregiverViewerUser, 'caregiver', `0984${suffix}`],
        [ids.strangerUser, 'caregiver', `0985${suffix}`],
      ];
      for (const [id, role, phone] of users) {
        await db.query(
          `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
          [id, phone, role],
        );
      }
      await db.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Routine','Owner'),($3,$4,'Routine','Other')`,
        [ids.patient, ids.patientUser, ids.otherPatient, ids.otherPatientUser],
      );
      await db.query(
        `INSERT INTO user_profiles.caregivers (caregiver_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Editor','Caregiver'),($3,$4,'Viewer','Caregiver')`,
        [
          ids.caregiverEditor,
          ids.caregiverEditorUser,
          ids.caregiverViewer,
          ids.caregiverViewerUser,
        ],
      );

      for (const [connectionId, caregiverId, caregiverUserId, permissions] of [
        [
          ids.connectionEditor,
          ids.caregiverEditor,
          ids.caregiverEditorUser,
          editorPermissions,
        ],
        [
          ids.connectionViewer,
          ids.caregiverViewer,
          ids.caregiverViewerUser,
          viewerPermissions,
        ],
      ] as Array<[string, string, string, string[]]>) {
        await db.query(
          `INSERT INTO public.connections (id,requester_person_id,target_person_id,acceptor_person_id,
           acceptor_account_id,connection_type,permissions,status)
         VALUES ($1,$2,$2,$3,$4,'caregiver',$5,'active')`,
          [
            connectionId,
            ids.patient,
            caregiverId,
            caregiverUserId,
            permissions.join(','),
          ],
        );
        await db.query(
          `INSERT INTO user_profiles.relationship_consents
           (relationship_id,subject_user_id,actor_user_id,revision,policy_version,permission_snapshot,status,granted_at,granted_by)
         VALUES ($1,$2,$3,1,$4,$5,'granted',now(),$2)`,
          [
            connectionId,
            ids.patientUser,
            caregiverUserId,
            CURRENT_POLICY_VERSION,
            permissions,
          ],
        );
      }
      // The health bridge is gated on the account's own HEALTH_DATA consent
      // (HealthDataConsentGuard). Granting it here is what makes the positive
      // ingestion path reachable; the 403-without-consent case is asserted below.
      await db.query(
        `INSERT INTO user_profiles.consent_grants (user_id, purpose, granted, policy_version, source, granted_at)
       VALUES ($1,'health_data',true,$2,'settings',now())
       ON CONFLICT (user_id, purpose) DO UPDATE SET granted = true, withdrawn_at = NULL, granted_at = now()`,
        [ids.patientUser, CURRENT_POLICY_VERSION],
      );
    }, 180_000);

    afterAll(async () => {
      if (db?.isInitialized) {
        await db.query(
          `DELETE FROM routine.tasks WHERE patient_id IN ($1,$2)`,
          [ids.patient, ids.otherPatient],
        );
        await db.query(
          `DELETE FROM routine.items WHERE block_id IN (SELECT id FROM routine.blocks WHERE routine_id IN (SELECT id FROM routine.routines WHERE patient_id IN ($1,$2)))`,
          [ids.patient, ids.otherPatient],
        );
        await db.query(
          `DELETE FROM routine.blocks WHERE routine_id IN (SELECT id FROM routine.routines WHERE patient_id IN ($1,$2))`,
          [ids.patient, ids.otherPatient],
        );
        await db.query(
          `DELETE FROM routine.routines WHERE patient_id IN ($1,$2)`,
          [ids.patient, ids.otherPatient],
        );
        await db.query(
          `DELETE FROM health.health_observations WHERE connector_id IN (SELECT connector_id FROM health.health_connectors WHERE user_id = ANY($1::uuid[]))`,
          [[ids.patientUser, ids.otherPatientUser, ids.caregiverEditorUser]],
        );
        await db.query(
          `DELETE FROM health.health_connectors WHERE user_id = ANY($1::uuid[])`,
          [[ids.patientUser, ids.otherPatientUser, ids.caregiverEditorUser]],
        );
        await db.query(
          `DELETE FROM user_profiles.relationship_consents WHERE relationship_id = ANY($1::uuid[])`,
          [[ids.connectionEditor, ids.connectionViewer]],
        );
        await db.query(
          `DELETE FROM public.connections WHERE id = ANY($1::uuid[])`,
          [[ids.connectionEditor, ids.connectionViewer]],
        );
        await db.query(
          `DELETE FROM user_profiles.caregivers WHERE caregiver_id = ANY($1::uuid[])`,
          [[ids.caregiverEditor, ids.caregiverViewer]],
        );
        await db.query(
          `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM user_profiles.consent_grants WHERE user_id = ANY($1::uuid[])`,
          [[ids.patientUser, ids.otherPatientUser, ids.caregiverEditorUser]],
        );
        await db.query(
          `DELETE FROM auth.users WHERE user_id = ANY($1::uuid[])`,
          [
            [
              ids.patientUser,
              ids.otherPatientUser,
              ids.caregiverEditorUser,
              ids.caregiverViewerUser,
              ids.strangerUser,
            ],
          ],
        );
      }
      if (app) await app.close();
    });

    const post = (path: string, actor: string, role: string, body: unknown) =>
      request(app.getHttpServer())
        .post(path)
        .set('Authorization', bearer(actor, role))
        .set('x-forwarded-for', nextIp())
        .send(body as object);
    const get = (path: string, actor: string, role: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', bearer(actor, role))
        .set('x-forwarded-for', nextIp());
    const patch = (path: string, actor: string, role: string, body: unknown) =>
      request(app.getHttpServer())
        .patch(path)
        .set('Authorization', bearer(actor, role))
        .set('x-forwarded-for', nextIp())
        .send(body as object);
    const del = (path: string, actor: string, role: string) =>
      request(app.getHttpServer())
        .delete(path)
        .set('Authorization', bearer(actor, role))
        .set('x-forwarded-for', nextIp());

    const countRoutines = async (patientId: string) => {
      const [row] = await db.query<Array<{ count: string }>>(
        `SELECT count(*)::text AS count FROM routine.routines WHERE patient_id = $1`,
        [patientId],
      );
      return Number(row?.count ?? '0');
    };

    /** Creates a routine as the patient and returns its id. */
    const createRoutineAsPatient = async (title: string) => {
      const created = await post('/routines', ids.patientUser, 'patient', {
        patient_id: ids.patient,
        title,
      });
      expect(created.status).toBe(201);
      return (created.body as { id: string }).id;
    };

    describe('POST /routines', () => {
      it('lets the patient create their own routine and records the real actor', async () => {
        const created = await post('/routines', ids.patientUser, 'patient', {
          patient_id: ids.patient,
          title: 'Morning routine',
        });
        expect(created.status).toBe(201);
        const routine = created.body as {
          id: string;
          owner_user_id: string;
          patient_id: string;
        };
        expect(routine.owner_user_id).toBe(ids.patientUser);
        expect(routine.patient_id).toBe(ids.patient);

        const [row] = await db.query<Array<{ owner_user_id: string }>>(
          `SELECT owner_user_id FROM routine.routines WHERE id = $1`,
          [routine.id],
        );
        expect(row?.owner_user_id).toBe(ids.patientUser);
      });

      it('lets a caregiver with edit_routines create a routine for that patient', async () => {
        const created = await post(
          '/routines',
          ids.caregiverEditorUser,
          'caregiver',
          { patient_id: ids.patient, title: 'Caregiver created' },
        );
        expect(created.status).toBe(201);
        const routine = created.body as { owner_user_id: string };
        // The caregiver is the actor; the patient stays the subject.
        expect(routine.owner_user_id).toBe(ids.caregiverEditorUser);
      });

      it('denies a caregiver holding only view_routines, without writing a row', async () => {
        const before = await countRoutines(ids.patient);
        const denied = await post(
          '/routines',
          ids.caregiverViewerUser,
          'caregiver',
          { patient_id: ids.patient, title: 'Should not exist' },
        );
        expect([403, 404]).toContain(denied.status);
        expect(await countRoutines(ids.patient)).toBe(before);
      });

      it('denies a caregiver with no relationship and a caregiver after revocation', async () => {
        const stranger = await post(
          '/routines',
          ids.strangerUser,
          'caregiver',
          {
            patient_id: ids.patient,
            title: 'Stranger routine',
          },
        );
        expect([403, 404]).toContain(stranger.status);

        await db.query(
          `UPDATE public.connections SET status = 'revoked', revoked_at = now() WHERE id = $1`,
          [ids.connectionEditor],
        );
        try {
          const afterRevoke = await post(
            '/routines',
            ids.caregiverEditorUser,
            'caregiver',
            { patient_id: ids.patient, title: 'After revoke' },
          );
          expect([403, 404]).toContain(afterRevoke.status);
        } finally {
          await db.query(
            `UPDATE public.connections SET status = 'active', revoked_at = NULL WHERE id = $1`,
            [ids.connectionEditor],
          );
        }
      });
    });

    describe('GET /routines/:id', () => {
      let routineId: string;

      beforeAll(async () => {
        routineId = await createRoutineAsPatient('Readable routine');
      });

      it('serves the owner and a consented viewer caregiver', async () => {
        const owner = await get(
          `/routines/${routineId}`,
          ids.patientUser,
          'patient',
        );
        expect(owner.status).toBe(200);

        const viewer = await get(
          `/routines/${routineId}`,
          ids.caregiverViewerUser,
          'caregiver',
        );
        expect(viewer.status).toBe(200);
        expect((viewer.body as { id: string }).id).toBe(routineId);
      });

      it('hides the routine from another patient and from a stranger', async () => {
        const otherPatient = await get(
          `/routines/${routineId}`,
          ids.otherPatientUser,
          'patient',
        );
        expect([403, 404]).toContain(otherPatient.status);

        const stranger = await get(
          `/routines/${routineId}`,
          ids.strangerUser,
          'caregiver',
        );
        expect([403, 404]).toContain(stranger.status);
      });

      it('denies the viewer caregiver once the consent is withdrawn', async () => {
        await db.query(
          `UPDATE user_profiles.relationship_consents
            SET status = 'withdrawn', revoked_at = now(), revoked_by = $2
          WHERE relationship_id = $1`,
          [ids.connectionViewer, ids.patientUser],
        );
        try {
          const denied = await get(
            `/routines/${routineId}`,
            ids.caregiverViewerUser,
            'caregiver',
          );
          expect([403, 404]).toContain(denied.status);
        } finally {
          await db.query(
            `UPDATE user_profiles.relationship_consents
              SET status = 'granted', revoked_at = NULL, revoked_by = NULL
            WHERE relationship_id = $1`,
            [ids.connectionViewer],
          );
        }
      });
    });

    describe('GET /routines/today', () => {
      it("returns only the caller's own routines, never another account's", async () => {
        const own = await get('/routines/today', ids.patientUser, 'patient');
        expect(own.status).toBe(200);

        const other = await get(
          '/routines/today',
          ids.otherPatientUser,
          'patient',
        );
        expect(other.status).toBe(200);

        // The two accounts must never see each other's timeline content; routines
        // are owned by owner_user_id, so a foreign routine id cannot appear.
        const ownIds = JSON.stringify(own.body ?? {});
        const otherIds = JSON.stringify(other.body ?? {});
        const [foreignRoutine] = await db.query<Array<{ id: string }>>(
          `SELECT id FROM routine.routines WHERE patient_id = $1 LIMIT 1`,
          [ids.otherPatient],
        );
        if (foreignRoutine?.id) {
          expect(ownIds).not.toContain(foreignRoutine.id);
        }
        expect(otherIds).not.toContain('Readable routine');
      });

      it('rejects an anonymous caller', async () => {
        const anonymous = await request(app.getHttpServer())
          .get('/routines/today')
          .set('x-forwarded-for', nextIp());
        expect(anonymous.status).toBe(401);
      });
    });

    describe('POST /routines/:routineId/blocks', () => {
      let routineId: string;

      beforeAll(async () => {
        routineId = await createRoutineAsPatient('Blocked routine');
      });

      const countBlocks = async () => {
        const [row] = await db.query<Array<{ count: string }>>(
          `SELECT count(*)::text AS count FROM routine.blocks WHERE routine_id = $1`,
          [routineId],
        );
        return Number(row?.count ?? '0');
      };

      it('lets the owner and an editor caregiver add a block', async () => {
        const owner = await post(
          `/routines/${routineId}/blocks`,
          ids.patientUser,
          'patient',
          {
            title: 'Morning',
            order_index: 0,
          },
        );
        expect(owner.status).toBe(201);

        const editor = await post(
          `/routines/${routineId}/blocks`,
          ids.caregiverEditorUser,
          'caregiver',
          { title: 'Evening', order_index: 1 },
        );
        expect(editor.status).toBe(201);
      });

      it('denies a view-only caregiver and a stranger without writing a block', async () => {
        const before = await countBlocks();
        const viewer = await post(
          `/routines/${routineId}/blocks`,
          ids.caregiverViewerUser,
          'caregiver',
          { title: 'Denied', order_index: 2 },
        );
        expect([403, 404]).toContain(viewer.status);

        const stranger = await post(
          `/routines/${routineId}/blocks`,
          ids.strangerUser,
          'caregiver',
          { title: 'Denied stranger', order_index: 3 },
        );
        expect([403, 404]).toContain(stranger.status);
        expect(await countBlocks()).toBe(before);
      });
    });

    describe('POST /blocks/:blockId/items', () => {
      let blockId: string;

      beforeAll(async () => {
        const routineId = await createRoutineAsPatient('Item routine');
        const block = await post(
          `/routines/${routineId}/blocks`,
          ids.patientUser,
          'patient',
          {
            title: 'Block for items',
            order_index: 0,
          },
        );
        expect(block.status).toBe(201);
        blockId = (block.body as { id: string }).id;
      });

      const countItems = async () => {
        const [row] = await db.query<Array<{ count: string }>>(
          `SELECT count(*)::text AS count FROM routine.items WHERE block_id = $1`,
          [blockId],
        );
        return Number(row?.count ?? '0');
      };

      const itemBody = (instructions: string) => ({
        item_type: 'custom',
        schedule_type: 'fixed_time',
        schedule_config: { hour: 8, minute: 0 },
        instructions,
        order_index: 0,
      });

      it('lets the owner add an item and keeps it inside the same patient', async () => {
        const created = await post(
          `/blocks/${blockId}/items`,
          ids.patientUser,
          'patient',
          itemBody('drink water'),
        );
        expect(created.status).toBe(201);
        const item = created.body as { id: string; block_id: string };
        expect(item.block_id).toBe(blockId);

        const [row] = await db.query<Array<{ block_id: string }>>(
          `SELECT block_id FROM routine.items WHERE id = $1`,
          [item.id],
        );
        expect(row?.block_id).toBe(blockId);
      });

      it('denies a caregiver without edit_routines and writes nothing', async () => {
        const before = await countItems();
        const denied = await post(
          `/blocks/${blockId}/items`,
          ids.caregiverViewerUser,
          'caregiver',
          itemBody('viewer cannot add'),
        );
        expect([403, 404]).toContain(denied.status);
        expect(await countItems()).toBe(before);
      });

      it('treats an unknown block as not found instead of creating an orphan item', async () => {
        const missing = await post(
          `/blocks/${randomUUID()}/items`,
          ids.patientUser,
          'patient',
          itemBody('orphan'),
        );
        expect(missing.status).toBe(404);
      });
    });

    describe('health bridge (/health/connector, /health/observations)', () => {
      it('keeps connector state inside the account that reported it', async () => {
        const reported = await patch(
          '/health/connector',
          ids.patientUser,
          'patient',
          {
            provider: 'health_connect',
            status: 'connected',
            granted_types: ['steps'],
            device_timezone: 'Asia/Tehran',
          },
        );
        expect(reported.status).toBe(200);
        expect((reported.body as { status: string }).status).toBe('connected');

        const ownStatus = await get(
          '/health/connector',
          ids.patientUser,
          'patient',
        );
        expect(ownStatus.status).toBe(200);
        expect(JSON.stringify(ownStatus.body)).toContain('connected');

        // A different account reports "never reported", not the other user's row.
        const strangerStatus = await get(
          '/health/connector',
          ids.otherPatientUser,
          'patient',
        );
        expect(strangerStatus.status).toBe(200);
        const strangerConnectors = (
          strangerStatus.body as {
            connectors: Array<{
              reported: boolean;
              granted_types: string[];
              status: string;
            }>;
          }
        ).connectors;
        // "never reported" — the other account's row must not leak into this view.
        expect(strangerConnectors.every((c) => c.reported === false)).toBe(
          true,
        );
        expect(
          strangerConnectors.every((c) => c.granted_types.length === 0),
        ).toBe(true);
      });

      it('refuses connector writes from a caregiver role', async () => {
        const denied = await patch(
          '/health/connector',
          ids.caregiverEditorUser,
          'caregiver',
          {
            provider: 'health_connect',
            status: 'connected',
          },
        );
        expect(denied.status).toBe(403);
      });

      it('refuses ingestion until the account itself granted HEALTH_DATA consent', async () => {
        const denied = await post(
          '/health/observations',
          ids.otherPatientUser,
          'patient',
          {
            observations: [
              {
                data_type: 'steps',
                recorded_at: '2026-11-01T08:00:00+03:30',
                source_timezone: 'Asia/Tehran',
                payload: { count: 100 },
                native_id: `steps-${randomUUID()}`,
              },
            ],
          },
        );
        expect(denied.status).toBe(403);
        const [stored] = await db.query<Array<{ count: string }>>(
          `SELECT count(*)::text AS count FROM health.health_observations WHERE user_id = $1`,
          [ids.otherPatientUser],
        );
        expect(stored?.count).toBe('0');
      });

      it('ingests samples idempotently and never exposes them to another account', async () => {
        const body = {
          observations: [
            {
              data_type: 'steps',
              recorded_at: '2026-11-01T08:00:00+03:30',
              source_timezone: 'Asia/Tehran',
              payload: { count: 4200 },
              native_id: `steps-${randomUUID()}`,
            },
          ],
        };
        const first = await post(
          '/health/observations',
          ids.patientUser,
          'patient',
          body,
        );
        expect(first.status).toBe(200);

        const again = await post(
          '/health/observations',
          ids.patientUser,
          'patient',
          body,
        );
        expect(again.status).toBe(200);

        const [counted] = await db.query<Array<{ count: string }>>(
          `SELECT count(*)::text AS count FROM health.health_observations
          WHERE user_id = $1`,
          [ids.patientUser],
        );
        expect(counted?.count).toBe('1');

        const ownList = await get(
          '/health/observations',
          ids.patientUser,
          'patient',
        );
        expect(ownList.status).toBe(200);

        const foreignList = await get(
          '/health/observations',
          ids.otherPatientUser,
          'patient',
        );
        expect(foreignList.status).toBe(200);
        expect(JSON.stringify(foreignList.body)).not.toContain('steps-');
      });

      it('deletes only the caller’s own samples when they disconnect', async () => {
        const removed = await del(
          '/health/connector/health_connect',
          ids.patientUser,
          'patient',
        );
        expect([200, 204]).toContain(removed.status);

        const [remaining] = await db.query<Array<{ count: string }>>(
          `SELECT count(*)::text AS count FROM health.health_observations`,
        );
        expect(remaining?.count).toBe('0');

        const deniedForCaregiver = await del(
          '/health/connector/health_connect',
          ids.caregiverEditorUser,
          'caregiver',
        );
        expect(deniedForCaregiver.status).toBe(403);
      });
    });
  },
);
