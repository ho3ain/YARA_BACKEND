import { createHash } from 'crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Store refresh tokens as SHA-256 digests instead of raw bearer strings.
 *
 * Why (reproduced issues, not style):
 *   - a database dump, a backup or any read of `auth.user_sessions` handed the
 *     attacker a live 30-day credential that bypasses password/OTP entirely;
 *   - the column was `varchar(255)` while a 30-day HS256 refresh token with the
 *     standard `sub`/`role` claims and a UUID `jti` is ~273 characters. Passing
 *     `length` to jsonwebtoken is silently IGNORED, so every such token was
 *     truncated to 255 on insert, never found again and every refresh failed —
 *     a max-length token could not be revoked either. A digest is a fixed 64
 *     characters, so token size and revocation stop being coupled.
 *
 * The backfill keeps existing sessions usable (their digests are computed from
 * the rows that are still there) and then drops the plaintext column. `down`
 * cannot recreate plaintext tokens by design; it restores a nullable column so
 * the schema shape returns while every old session requires a fresh login.
 */
export class HashRefreshTokens1799500000000 implements MigrationInterface {
  name = 'HashRefreshTokens1799500000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE auth.user_sessions ADD COLUMN IF NOT EXISTS refresh_token_hash varchar(64)`,
    );

    const rows = (await queryRunner.query(
      `SELECT session_id, refresh_token FROM auth.user_sessions WHERE refresh_token_hash IS NULL`,
    )) as Array<{ session_id: string; refresh_token: string }>;
    for (const row of rows) {
      const digest = createHash('sha256')
        .update(row.refresh_token)
        .digest('hex');
      await queryRunner.query(
        `UPDATE auth.user_sessions SET refresh_token_hash = $1 WHERE session_id = $2`,
        [digest, row.session_id],
      );
    }

    // Rows inserted by an old writer between the backfill and the drop still
    // have plaintext and no digest; hash them before enforcing NOT NULL. Done
    // in JavaScript on purpose: it needs no pgcrypto extension, so the
    // migration runs with the same (non-superuser) migration role everywhere.
    const late = (await queryRunner.query(
      `SELECT session_id, refresh_token FROM auth.user_sessions WHERE refresh_token_hash IS NULL`,
    )) as Array<{ session_id: string; refresh_token: string }>;
    for (const row of late) {
      const digest = createHash('sha256')
        .update(row.refresh_token)
        .digest('hex');
      await queryRunner.query(
        `UPDATE auth.user_sessions SET refresh_token_hash = $1 WHERE session_id = $2`,
        [digest, row.session_id],
      );
    }

    await queryRunner.query(
      `ALTER TABLE auth.user_sessions ALTER COLUMN refresh_token_hash SET NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS UQ_user_sessions_refresh_token_hash
         ON auth.user_sessions (refresh_token_hash)`,
    );
    await queryRunner.query(
      `ALTER TABLE auth.user_sessions DROP COLUMN IF EXISTS refresh_token`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS auth.UQ_user_sessions_refresh_token_hash`,
    );
    await queryRunner.query(
      `ALTER TABLE auth.user_sessions ADD COLUMN IF NOT EXISTS refresh_token varchar(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE auth.user_sessions DROP COLUMN IF EXISTS refresh_token_hash`,
    );
  }
}
