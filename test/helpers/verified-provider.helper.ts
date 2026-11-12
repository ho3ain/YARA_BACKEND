import { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';

const DEFAULT_REVIEWER_PASS = 'Reviewer!2026-verify';
const DEFAULT_SALT = '14'.repeat(16);

let docSeq = 0;

const reviewerCache = new WeakMap<
  INestApplication,
  Promise<{ userId: string; token: string }>
>();

async function nextUniquePng(seedOffset: number): Promise<Buffer> {
  docSeq += 1;
  const n = docSeq + seedOffset * 17;
  const r = (n * 53 + 29) % 251;
  const g = (n * 97 + 61) % 251;
  const b = (n * 149 + 113) % 251;
  return sharp({
    create: {
      width: 64,
      height: 48,
      channels: 3,
      background: { r, g, b },
    },
  })
    .png()
    .toBuffer();
}

export async function ensureSuperAdminReviewer(
  app: INestApplication,
  db: DataSource,
): Promise<{ userId: string; token: string }> {
  const existing = reviewerCache.get(app);
  if (existing) return existing;

  const task = (async () => {
    const server = app.getHttpServer() as Server;
    const tag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const email = `e2e-provider-reviewer-${tag}@verify.local`;
    const phone = `+3299${String(Date.now()).slice(-6)}${String(Math.floor(Math.random() * 900) + 100)}`;
    const passwordHash = await bcrypt.hash(
      DEFAULT_REVIEWER_PASS + DEFAULT_SALT,
      4,
    );
    const rows = await db.query<Array<{ user_id: string }>>(
      `INSERT INTO auth.users (user_id, phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
       VALUES ($1, $2, $3, $4, $5, 'super_admin', 'active', true, 'fa')
       RETURNING user_id`,
      [randomUUID(), phone, email, passwordHash, DEFAULT_SALT],
    );
    const userId = rows[0].user_id;

    const login = await request(server)
      .post('/auth/login')
      .send({ email, password: DEFAULT_REVIEWER_PASS });
    if (login.status !== 200) {
      throw new Error(
        `Reviewer login failed (${login.status}): ${JSON.stringify(login.body)}`,
      );
    }
    const token = (login.body as { access_token: string }).access_token;

    const policyRes = await request(server)
      .post('/admin/provider-reviews/policies')
      .set('Authorization', `Bearer ${token}`)
      .send({
        approval_reference:
          'E2E canonical verification helper — test-only governance policy seed',
      });
    if (![200, 201].includes(policyRes.status)) {
      throw new Error(
        `Failed to ensure provider governance policies (${policyRes.status}): ${JSON.stringify(policyRes.body)}`,
      );
    }

    return { userId, token };
  })();

  reviewerCache.set(app, task);
  return task;
}

export interface CanonicalProviderOptions {
  userId: string;
  token: string;
  providerType: 'doctor' | 'pharmacist';
  firstName: string;
  lastName: string;
  licenseNumber: string;
}

/**
 * Provision real canonical Phase-1 provider verification through the actual
 * HTTP workflow (`provider-registration` -> document upload -> draft -> submit
 * -> `super_admin` review/approval) without bypassing ProfessionalAuthorityGuard,
 * RLS, or evidence immutability.
 */
export async function verifyProviderCanonically(
  app: INestApplication,
  db: DataSource,
  opts: CanonicalProviderOptions,
): Promise<{ applicationId: string; reviewerUserId: string }> {
  const server = app.getHttpServer() as Server;
  const reviewer = await ensureSuperAdminReviewer(app, db);

  await db.query(
    `INSERT INTO auth.provider_registration_channels (user_id, provider_type, channel)
     VALUES ($1, $2, 'panel')
     ON CONFLICT (user_id) DO NOTHING`,
    [opts.userId, opts.providerType],
  );

  const authHeader = `Bearer ${opts.token}`;
  const reviewerAuth = `Bearer ${reviewer.token}`;

  const initRes = await request(server)
    .post('/provider-registration/me')
    .set('Authorization', authHeader)
    .send({});
  if (![200, 201].includes(initRes.status)) {
    throw new Error(
      `POST /provider-registration/me failed (${initRes.status}): ${JSON.stringify(initRes.body)}`,
    );
  }
  const initBody = initRes.body as { application_id: string; version: number };
  const applicationId = initBody.application_id;
  let version = initBody.version;

  const docIds: Record<'identity' | 'credential', string> = {
    identity: '',
    credential: '',
  };
  for (const [idx, dim] of (['identity', 'credential'] as const).entries()) {
    const png = await nextUniquePng(idx + 1);
    const up = await request(server)
      .post(`/provider-registration/me/documents/${dim}`)
      .set('Authorization', authHeader)
      .set('If-Match', String(version))
      .attach('file', png, {
        filename: `${dim}.png`,
        contentType: 'image/png',
      });
    if (up.status !== 201) {
      throw new Error(
        `Document upload (${dim}) failed (${up.status}): ${JSON.stringify(up.body)}`,
      );
    }
    const upBody = up.body as {
      version: number;
      document: { document_id: string };
    };
    version = upBody.version;
    docIds[dim] = upBody.document.document_id;
  }

  const draftRes = await request(server)
    .patch('/provider-registration/me')
    .set('Authorization', authHeader)
    .send({
      expected_version: version,
      draft: {
        first_name: opts.firstName,
        last_name: opts.lastName,
        license_number: opts.licenseNumber,
        claims: [
          {
            dimension: 'identity',
            value: `${opts.firstName} ${opts.lastName}`,
            document_ids: [docIds.identity],
          },
          {
            dimension: 'credential',
            value: opts.licenseNumber,
            document_ids: [docIds.credential],
          },
        ],
      },
    });
  if (draftRes.status !== 200) {
    throw new Error(
      `PATCH /provider-registration/me failed (${draftRes.status}): ${JSON.stringify(draftRes.body)}`,
    );
  }
  version = (draftRes.body as { version: number }).version;

  const submitRes = await request(server)
    .post('/provider-registration/me/submit')
    .set('Authorization', authHeader)
    .send({ expected_version: version });
  if (submitRes.status !== 201) {
    throw new Error(
      `POST /provider-registration/me/submit failed (${submitRes.status}): ${JSON.stringify(submitRes.body)}`,
    );
  }
  version = (submitRes.body as { version: number }).version;

  const startRes = await request(server)
    .post(`/admin/provider-reviews/${applicationId}/decisions`)
    .set('Authorization', reviewerAuth)
    .send({
      expected_version: version,
      state: 'UNDER_REVIEW',
      reason: 'E2E canonical verification review started',
      evidence_source: 'E2E uploaded identity and credential documents',
    });
  if (startRes.status !== 201) {
    throw new Error(
      `UNDER_REVIEW decision failed (${startRes.status}): ${JSON.stringify(startRes.body)}`,
    );
  }
  version = (startRes.body as { version: number }).version;

  const detailRes = await request(server)
    .get(`/admin/provider-reviews/${applicationId}`)
    .set('Authorization', reviewerAuth);
  if (detailRes.status !== 200) {
    throw new Error(
      `GET /admin/provider-reviews/${applicationId} failed (${detailRes.status})`,
    );
  }
  const detailBody = detailRes.body as {
    claims: Array<{ claim_id: string; version: number; dimension: string }>;
  };
  const validFrom = new Date(Date.now() - 60_000).toISOString();
  const claimDecisions = detailBody.claims.map((c) => ({
    claim_id: c.claim_id,
    expected_version: c.version,
    status: 'verified' as const,
    valid_from: validFrom,
  }));

  const approveRes = await request(server)
    .post(`/admin/provider-reviews/${applicationId}/decisions`)
    .set('Authorization', reviewerAuth)
    .send({
      expected_version: version,
      state: 'APPROVED',
      reason: 'E2E canonical verification approved with linked documents',
      evidence_source: 'E2E uploaded identity and credential documents',
      claim_decisions: claimDecisions,
    });
  if (approveRes.status !== 201) {
    throw new Error(
      `APPROVED decision failed (${approveRes.status}): ${JSON.stringify(approveRes.body)}`,
    );
  }

  const eligibleRows = await db.query<Array<{ eligible: boolean }>>(
    `SELECT user_profiles.provider_is_eligible($1, NULL) AS eligible`,
    [opts.userId],
  );
  if (!eligibleRows[0]?.eligible) {
    throw new Error(
      `Provider ${opts.userId} failed canonical eligibility post-approval`,
    );
  }

  return { applicationId, reviewerUserId: reviewer.userId };
}

/**
 * Delete test-created auth.users that do NOT own immutable canonical provider
 * evidence / review records (`ON DELETE RESTRICT` + `IMMUTABLE_PROVIDER_EVIDENCE`).
 */
export async function cleanupMutableTestUsers(
  db: DataSource,
  userIds: string[],
): Promise<void> {
  if (!userIds.length) return;
  await db.query(
    `DELETE FROM auth.provider_registration_channels prc
     WHERE prc.user_id = ANY($1::uuid[])
       AND NOT EXISTS (
         SELECT 1 FROM user_profiles.provider_applications pa
         WHERE pa.user_id = prc.user_id
       )`,
    [userIds],
  );
  await db.query(
    `DELETE FROM auth.users u
     WHERE u.user_id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM user_profiles.provider_applications pa WHERE pa.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_profiles.provider_reviews pr WHERE pr.reviewer_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_profiles.provider_claims pc WHERE pc.reviewed_by = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_profiles.provider_governance_policies pgp WHERE pgp.approved_by = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM auth.provider_registration_channels prc WHERE prc.user_id = u.user_id)`,
    [userIds],
  );
}
