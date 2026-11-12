import { Logger } from '@nestjs/common';
import {
  resolveDbSynchronize,
  resolveDbSynchronizeWithLogging,
} from './db-synchronize.policy';

/**
 * RV-B016 / DBCFG-002 regression.
 *
 * The previous resolution defaulted `synchronize` to TRUE whenever
 * DB_SYNCHRONIZE was absent, so any production deployment missing that one
 * variable booted with TypeORM schema synchronization enabled — able to ALTER
 * the live schema and drop columns/constraints at startup. These tests pin the
 * fail-closed replacement, with the production refusals listed first because
 * they are the cases that protect data.
 */
describe('db synchronize policy (DBCFG-002 / RV-B016)', () => {
  describe('production must never synchronize', () => {
    it('refuses an explicit DB_SYNCHRONIZE=true in production', () => {
      const decision = resolveDbSynchronize({
        nodeEnv: 'production',
        dbSynchronize: 'true',
      });
      expect(decision.synchronize).toBe(false);
      expect(decision.isProduction).toBe(true);
      expect(decision.refusedInProduction).toBe(true);
    });

    it('stays off when DB_SYNCHRONIZE is missing entirely in production', () => {
      // This is the exact configuration that used to default to true.
      expect(resolveDbSynchronize({ nodeEnv: 'production' }).synchronize).toBe(
        false,
      );
      expect(
        resolveDbSynchronize({
          nodeEnv: 'production',
          dbSynchronize: undefined,
        }).synchronize,
      ).toBe(false);
      expect(
        resolveDbSynchronize({ nodeEnv: 'production', dbSynchronize: '' })
          .synchronize,
      ).toBe(false);
    });

    it('recognises production spellings and casing', () => {
      for (const nodeEnv of ['production', 'PROD', ' Production ', 'prod']) {
        expect({
          nodeEnv,
          synchronize: resolveDbSynchronize({ nodeEnv, dbSynchronize: 'true' })
            .synchronize,
        }).toEqual({ nodeEnv, synchronize: false });
      }
    });

    it('honours an explicit opt-out in production', () => {
      const decision = resolveDbSynchronize({
        nodeEnv: 'production',
        dbSynchronize: 'false',
      });
      expect(decision.synchronize).toBe(false);
      // An opt-out is not a misconfiguration, so it must not be reported as one.
      expect(decision.refusedInProduction).toBe(false);
    });
  });

  describe('unknown or non-development environments fail closed', () => {
    it('does not synchronize when NODE_ENV is unset or unrecognised', () => {
      for (const nodeEnv of [
        undefined,
        null,
        '',
        'staging',
        'qa',
        'UAT',
        'weird',
      ]) {
        expect({
          nodeEnv: nodeEnv ?? null,
          synchronize: resolveDbSynchronize({ nodeEnv, dbSynchronize: 'true' })
            .synchronize,
        }).toEqual({ nodeEnv: nodeEnv ?? null, synchronize: false });
      }
    });

    it('does not treat truthy-looking non-"true" values as enabled', () => {
      for (const dbSynchronize of [
        '1',
        'yes',
        'on',
        'enable',
        'ture',
        'TRUE!',
      ]) {
        expect({
          dbSynchronize,
          synchronize: resolveDbSynchronize({
            nodeEnv: 'development',
            dbSynchronize,
          }).synchronize,
        }).toEqual({ dbSynchronize, synchronize: false });
      }
    });
  });

  describe('development and test keep the inner loop working', () => {
    it('enables synchronization only when explicitly asked for', () => {
      for (const nodeEnv of ['development', 'dev', 'test', ' TEST ']) {
        expect(
          resolveDbSynchronize({ nodeEnv, dbSynchronize: 'true' }).synchronize,
        ).toBe(true);
      }
    });

    it('stays off by default in development when the variable is absent', () => {
      // Opt-in, not opt-out: a missing variable is never an implicit enable.
      expect(resolveDbSynchronize({ nodeEnv: 'development' }).synchronize).toBe(
        false,
      );
    });

    it('lets an explicit false win in development', () => {
      expect(
        resolveDbSynchronize({ nodeEnv: 'development', dbSynchronize: 'false' })
          .synchronize,
      ).toBe(false);
    });
  });

  describe('logging', () => {
    it('reports a refused production request as an error', () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      const result = resolveDbSynchronizeWithLogging({
        nodeEnv: 'production',
        dbSynchronize: 'true',
      });

      expect(result).toBe(false);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0][0]).toMatch(/REFUSED/);
      expect(warn).not.toHaveBeenCalled();

      error.mockRestore();
      warn.mockRestore();
    });

    it('warns when development synchronization is actually enabled', () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      const result = resolveDbSynchronizeWithLogging({
        nodeEnv: 'development',
        dbSynchronize: 'true',
      });

      expect(result).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();

      error.mockRestore();
      warn.mockRestore();
    });

    it('stays quiet for the safe production configuration', () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      expect(
        resolveDbSynchronizeWithLogging({
          nodeEnv: 'production',
          dbSynchronize: 'false',
        }),
      ).toBe(false);
      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();

      error.mockRestore();
      warn.mockRestore();
    });
  });
});
