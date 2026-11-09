import { Logger, ServiceUnavailableException } from '@nestjs/common';

import {
  SchedulerFailureReporter,
  classifySchedulerFailure,
  runGuardedCron,
  summarizeSchedulerError,
} from './scheduler-failure';

describe('BOOT-SCHED-002 — scheduler failure classification', () => {
  it('classifies a missing/inactive product policy as an expected no-op', () => {
    const error = new ServiceUnavailableException(
      'POLICY_NOT_EFFECTIVE: scanner requires an approved, validated, effective version',
    );
    expect(classifySchedulerFailure(error)).toBe('policy_not_effective');
    expect(
      classifySchedulerFailure(
        new ServiceUnavailableException(
          'POLICY_NOT_EFFECTIVE: payment_reconciliation requires an approved, validated, effective version',
        ),
      ),
    ).toBe('policy_not_effective');
  });

  it('classifies a PostgreSQL connection timeout as transient', () => {
    expect(
      classifySchedulerFailure(
        new Error('Connection terminated due to connection timeout'),
      ),
    ).toBe('transient_database');
    expect(
      classifySchedulerFailure(new Error('Connection terminated unexpectedly')),
    ).toBe('transient_database');
    const sqlState = Object.assign(new Error('connection failure'), {
      code: '08006',
    });
    expect(classifySchedulerFailure(sqlState)).toBe('transient_database');
    const nodeCode = Object.assign(new Error('socket hang up'), {
      code: 'ECONNRESET',
    });
    expect(classifySchedulerFailure(nodeCode)).toBe('transient_database');
  });

  it('keeps genuine defects loud as unexpected', () => {
    expect(
      classifySchedulerFailure(new Error('Cannot read property of null')),
    ).toBe('unexpected');
    expect(classifySchedulerFailure(new Error('INVALID_SCAN_TRANSITION'))).toBe(
      'unexpected',
    );
  });

  it('redacts tokens/secrets and bounds the summary to one line', () => {
    const summary = summarizeSchedulerError(
      new Error(
        'failed with ghp_ABCDEF1234567890 and Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig\nsecond line',
      ),
    );
    expect(summary).not.toContain('ghp_');
    expect(summary).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(summary).toContain('[REDACTED_TOKEN]');
    expect(summary).toContain('[REDACTED]');
    expect(summary).not.toContain('\n');
    expect(summary.length).toBeLessThanOrEqual(300);
  });
});

describe('BOOT-SCHED-002 — throttled, honest reporting', () => {
  function reporterWithSpy() {
    const logger = new Logger('SchedulerTest');
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = jest
      .spyOn(logger, 'error')
      .mockImplementation(() => undefined);
    return {
      reporter: new SchedulerFailureReporter(logger, 60_000),
      warn,
      error,
    };
  }

  it('reports an expected failure once per window and re-arms after reset', () => {
    const { reporter, warn, error } = reporterWithSpy();
    const policyError = new ServiceUnavailableException(
      'POLICY_NOT_EFFECTIVE: scanner requires an approved, validated, effective version',
    );
    reporter.report('scanner', policyError, 1_000_000);
    reporter.report('scanner', policyError, 1_010_000);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('state left unchanged');
    expect(String(warn.mock.calls[0][0])).toContain('policy_not_effective');

    reporter.report('scanner', policyError, 1_070_000);
    expect(warn).toHaveBeenCalledTimes(2);

    reporter.reset('scanner');
    reporter.report('scanner', policyError, 1_080_000);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('never throttles an unexpected defect and includes its stack', () => {
    const { reporter, warn, error } = reporterWithSpy();
    const defect = new Error('unexpected null dereference');
    reporter.report('sweep', defect, 1_000_000);
    reporter.report('sweep', defect, 1_000_001);
    expect(error).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalled();
    expect(error.mock.calls[0][1]).toBe(defect.stack);
  });

  it('runGuardedCron returns real work, and a zero-work fallback on failure', async () => {
    const { reporter, warn } = reporterWithSpy();
    await expect(
      runGuardedCron(reporter, 'ok', 0, () => Promise.resolve(7)),
    ).resolves.toBe(7);

    const policyError = new ServiceUnavailableException(
      'POLICY_NOT_EFFECTIVE: scanner requires an approved, validated, effective version',
    );
    await expect(
      runGuardedCron(reporter, 'scanner', 0, () => Promise.reject(policyError)),
    ).resolves.toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);

    // A later success clears the throttle, so the next failure is visible.
    await runGuardedCron(reporter, 'scanner', 0, () => Promise.resolve(1));
    await expect(
      runGuardedCron(reporter, 'scanner', 0, () => Promise.reject(policyError)),
    ).resolves.toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
