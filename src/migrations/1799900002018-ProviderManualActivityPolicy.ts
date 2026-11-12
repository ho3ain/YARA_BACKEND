import { MigrationInterface, QueryRunner } from 'typeorm';

/** User-selected scope: no mandatory expiry-management product feature.
 * Null validity end is not a fabricated duration. Known expired evidence still
 * denies authority. Superseded governance records remain immutable history. */
export class ProviderManualActivityPolicy1799900002018 implements MigrationInterface {
  name = 'ProviderManualActivityPolicy1799900002018';
  async up(q: QueryRunner): Promise<void> {
    const constraints = (await q.query(
      `SELECT conname FROM pg_constraint WHERE conrelid='user_profiles.provider_claims'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%dimension%' AND pg_get_constraintdef(oid) LIKE '%credential%' AND pg_get_constraintdef(oid) LIKE '%expires_at%'`,
    )) as Array<{ conname: string }>;
    if (constraints.length !== 1)
      throw new Error('EXPECTED_SINGLE_LEGACY_CREDENTIAL_EXPIRY_CONSTRAINT');
    for (const row of constraints)
      await q.query(
        `ALTER TABLE user_profiles.provider_claims DROP CONSTRAINT "${row.conname.replace(/"/g, '""')}"`,
      );
    await q.query(
      'ALTER TABLE user_profiles.provider_service_authorizations ALTER COLUMN expires_at DROP NOT NULL',
    );
    await q.query('DROP INDEX user_profiles.provider_governance_current');
    await q.query(
      `CREATE FUNCTION user_profiles.provider_current_policy(policy_key text) RETURNS SETOF user_profiles.provider_governance_policies LANGUAGE sql STABLE AS $$ SELECT p.* FROM user_profiles.provider_governance_policies p WHERE p.key=policy_key AND p.status='approved' AND p.version=(SELECT max(v.version) FROM user_profiles.provider_governance_policies v WHERE v.key=policy_key) $$`,
    );
    const [row] = (await q.query(
      `SELECT pg_get_functiondef('user_profiles.provider_is_eligible(uuid,uuid)'::regprocedure) definition`,
    )) as Array<{ definition: string }>;
    for (const expected of [
      "FROM user_profiles.provider_governance_policies WHERE key='review' AND status='approved'",
      "FROM user_profiles.provider_governance_policies WHERE key='expiry' AND status='approved'",
      "c.dimension='credential' AND c.status='verified' AND c.valid_from<=now() AND c.expires_at>now()",
      "sa.status='authorized' AND sa.expires_at>now()",
    ])
      if (row.definition.split(expected).length !== 2)
        throw new Error('UNRECOGNIZED_CANONICAL_PROVIDER_AUTHORITY_SQL');
    await q.query(
      row.definition
        .replace(
          "FROM user_profiles.provider_governance_policies WHERE key='review' AND status='approved'",
          "FROM user_profiles.provider_current_policy('review')",
        )
        .replace(
          "FROM user_profiles.provider_governance_policies WHERE key='expiry' AND status='approved'",
          "FROM user_profiles.provider_current_policy('expiry')",
        )
        .replace(
          "c.dimension='credential' AND c.status='verified' AND c.valid_from<=now() AND c.expires_at>now()",
          "c.dimension='credential' AND c.status='verified' AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>now())",
        )
        .replace(
          "sa.status='authorized' AND sa.expires_at>now()",
          "sa.status='authorized' AND (sa.expires_at IS NULL OR sa.expires_at>now())",
        ),
    );
  }
  async down(q: QueryRunner): Promise<void> {
    const [rows] = (await q.query(
      `SELECT (SELECT count(*) FROM user_profiles.provider_claims WHERE dimension='credential' AND status='verified' AND expires_at IS NULL)+(SELECT count(*) FROM user_profiles.provider_service_authorizations WHERE expires_at IS NULL)+(SELECT count(*) FROM (SELECT key FROM user_profiles.provider_governance_policies WHERE status='approved' GROUP BY key HAVING count(*)>1) x) AS n`,
    )) as Array<{ n: string }>;
    if (Number(rows.n) > 0)
      throw new Error(
        'MANUAL_POLICY_DATA_REQUIRES_EXPLICIT_ROLLBACK_RECONCILIATION',
      );
    const [row] = (await q.query(
      `SELECT pg_get_functiondef('user_profiles.provider_is_eligible(uuid,uuid)'::regprocedure) definition`,
    )) as Array<{ definition: string }>;
    await q.query(
      row.definition
        .replace(
          "FROM user_profiles.provider_current_policy('review')",
          "FROM user_profiles.provider_governance_policies WHERE key='review' AND status='approved'",
        )
        .replace(
          "FROM user_profiles.provider_current_policy('expiry')",
          "FROM user_profiles.provider_governance_policies WHERE key='expiry' AND status='approved'",
        )
        .replace(
          "c.dimension='credential' AND c.status='verified' AND c.valid_from<=now() AND (c.expires_at IS NULL OR c.expires_at>now())",
          "c.dimension='credential' AND c.status='verified' AND c.valid_from<=now() AND c.expires_at>now()",
        )
        .replace(
          "sa.status='authorized' AND (sa.expires_at IS NULL OR sa.expires_at>now())",
          "sa.status='authorized' AND sa.expires_at>now()",
        ),
    );
    await q.query('DROP FUNCTION user_profiles.provider_current_policy(text)');
    await q.query(
      "CREATE UNIQUE INDEX provider_governance_current ON user_profiles.provider_governance_policies(key) WHERE status='approved'",
    );
    await q.query(
      'ALTER TABLE user_profiles.provider_service_authorizations ALTER COLUMN expires_at SET NOT NULL',
    );
    await q.query(
      "ALTER TABLE user_profiles.provider_claims ADD CONSTRAINT provider_credential_expiry_required_legacy CHECK(status<>'verified' OR dimension<>'credential' OR expires_at IS NOT NULL)",
    );
  }
}
