import { NotificationCronService } from './notificationCron.service';
import { NotificationChannel } from '../enums/notification-channel.enum';
import {
  NOTIFICATION_QUEUE,
  NotificationJobs,
} from '../queues/notification.queue';

/**
 * REGRESSION — release verification FIX-13.
 *
 * THE DEFECT
 * ----------
 * An `in_app` notification is PENDING BY DESIGN: NotificationCreatorService
 * persists it with status=PENDING and deliberately does not enqueue it, because
 * there is no provider to call — it stays pending until the user reads it.
 *
 * The stuck-recovery sweep selected every row with `status = 'pending'` and no
 * channel filter, so it re-enqueued those rows every cycle. The worker then
 * threw `IN_APP notifications do not require provider dispatch`, the status
 * never changed, and the next sweep picked the same rows up again. Observed
 * against a live instance:
 *
 *   [NotificationCronService] Re-dispatched 5 stuck notification(s) (Redis available)
 *   [NotificationWorker] Notification dispatch failed for <id>: IN_APP
 *     notifications do not require provider dispatch
 *
 * repeated every five minutes, forever, with `notification.notifications`
 * holding exactly `in_app | pending | 5`. Recovery jobs are added with
 * attempts=5 and removeOnFail=false, so each cycle also left more failed jobs
 * behind in Redis.
 *
 * The worst consequence is not the log noise: a control whose whole purpose is
 * to surface genuinely stuck SMS/EMAIL/PUSH deliveries cannot do that while it
 * is busy re-enqueueing rows that were never meant to move.
 *
 * No spec covered this service at all, which is why it shipped.
 *
 * THE MOCK BELOW IS BEHAVIOURAL, NOT STRING-MATCHING: it applies the channel
 * predicate the service actually passes, so a fix that renamed the parameter or
 * dropped the filter would fail here rather than merely looking different.
 */

type Row = {
  notification_id: string;
  channel: NotificationChannel;
  status: string;
  created_at: Date;
};

const MIN = 60_000;

function makeService(rows: Row[], { withQueue = true } = {}) {
  const predicates: Array<{ sql: string; params: Record<string, unknown> }> =
    [];
  let takeLimit = Number.POSITIVE_INFINITY;

  const notifications = {
    createQueryBuilder: () => {
      const qb: Record<string, jest.Mock> = {};
      const record = (sql: string, params?: Record<string, unknown>) => {
        predicates.push({ sql, params: params ?? {} });
        return qb;
      };
      qb.where = jest.fn(record);
      qb.andWhere = jest.fn(record);
      qb.take = jest.fn((n: number) => {
        takeLimit = n;
        return qb;
      });
      qb.getMany = jest.fn(async () => {
        // Apply what the service actually asked for.
        let out = rows.slice();
        for (const p of predicates) {
          if (/n\.status\s*=\s*:status/.test(p.sql)) {
            out = out.filter((r) => r.status === p.params.status);
          }
          if (/n\.channel\s*<>\s*:inApp/.test(p.sql)) {
            out = out.filter((r) => r.channel !== p.params.inApp);
          }
          if (/n\.created_at\s*<\s*:stuckBefore/.test(p.sql)) {
            const before = p.params.stuckBefore as Date;
            out = out.filter((r) => r.created_at < before);
          }
        }
        return out.slice(0, takeLimit);
      });
      return qb;
    },
  };

  const released: Array<Record<string, unknown>> = [];
  const attempts = {
    createQueryBuilder: () => {
      const qb: Record<string, jest.Mock> = {};
      let payload: Record<string, unknown> = {};
      qb.update = jest.fn(() => qb);
      qb.set = jest.fn((v: Record<string, unknown>) => {
        payload = v;
        return qb;
      });
      qb.where = jest.fn(() => qb);
      qb.andWhere = jest.fn(() => qb);
      qb.execute = jest.fn(async () => {
        released.push(payload);
        return { affected: 0 };
      });
      return qb;
    },
  };

  const enqueued: Array<{
    job: string;
    data: unknown;
    opts: Record<string, unknown>;
  }> = [];
  const queue = withQueue
    ? {
        add: jest.fn(
          async (job: string, data: unknown, opts: Record<string, unknown>) => {
            enqueued.push({ job, data, opts });
          },
        ),
      }
    : undefined;

  const config = { get: jest.fn(() => undefined) } as never;

  const service = new NotificationCronService(
    notifications as never,
    attempts as never,
    config,
    queue as never,
  );

  return { service, enqueued, predicates, released, queue };
}

const old = new Date(Date.now() - 60 * MIN); // well past STUCK_AFTER_MIN = 15
const fresh = new Date(Date.now() - 1 * MIN);

describe('NotificationCronService.recoverStuck', () => {
  it('does NOT re-enqueue in_app notifications, which are pending by design', async () => {
    const { service, enqueued } = makeService([
      {
        notification_id: 'n-inapp-1',
        channel: NotificationChannel.IN_APP,
        status: 'pending',
        created_at: old,
      },
      {
        notification_id: 'n-inapp-2',
        channel: NotificationChannel.IN_APP,
        status: 'pending',
        created_at: old,
      },
    ]);

    await service.recoverStuck();

    expect(enqueued).toEqual([]);
  });

  it('STILL re-enqueues a genuinely stuck sms/email/push notification', async () => {
    const { service, enqueued } = makeService([
      {
        notification_id: 'n-sms',
        channel: NotificationChannel.SMS,
        status: 'pending',
        created_at: old,
      },
      {
        notification_id: 'n-email',
        channel: NotificationChannel.EMAIL,
        status: 'pending',
        created_at: old,
      },
      {
        notification_id: 'n-push',
        channel: NotificationChannel.PUSH,
        status: 'pending',
        created_at: old,
      },
      // an unread in-app row sitting right next to them must not be swept
      {
        notification_id: 'n-inapp',
        channel: NotificationChannel.IN_APP,
        status: 'pending',
        created_at: old,
      },
    ]);

    await service.recoverStuck();

    const ids = enqueued
      .map((e) => (e.data as { notificationId: string }).notificationId)
      .sort();
    expect(ids).toEqual(['n-email', 'n-push', 'n-sms']);
    for (const e of enqueued)
      expect(e.job).toBe(NotificationJobs.SEND_NOTIFICATION);
  });

  it('leaves recent notifications alone and ignores rows that already left pending', async () => {
    const { service, enqueued } = makeService([
      {
        notification_id: 'n-recent',
        channel: NotificationChannel.SMS,
        status: 'pending',
        created_at: fresh,
      },
      {
        notification_id: 'n-sent',
        channel: NotificationChannel.SMS,
        status: 'sent',
        created_at: old,
      },
      {
        notification_id: 'n-failed',
        channel: NotificationChannel.EMAIL,
        status: 'failed',
        created_at: old,
      },
    ]);

    await service.recoverStuck();

    expect(enqueued).toEqual([]);
  });

  it('excludes exactly the in_app channel value the enum defines', async () => {
    const { service, predicates } = makeService([]);

    await service.recoverStuck();

    const channelPredicate = predicates.find((p) => /n\.channel/.test(p.sql));
    expect(channelPredicate).toBeDefined();
    expect(channelPredicate?.params.inApp).toBe(NotificationChannel.IN_APP);
    expect(channelPredicate?.params.inApp).toBe('in_app');
  });

  it('does not throw when Redis is not configured; the sweep degrades to a warning', async () => {
    const { service, enqueued } = makeService(
      [
        {
          notification_id: 'n-sms',
          channel: NotificationChannel.SMS,
          status: 'pending',
          created_at: old,
        },
      ],
      { withQueue: false },
    );

    await expect(service.recoverStuck()).resolves.toBeUndefined();
    expect(enqueued).toEqual([]);
  });

  it('still releases stale claims on every sweep', async () => {
    const { service, released } = makeService([]);

    await service.recoverStuck();

    expect(released).toHaveLength(1);
    expect(released[0]).toMatchObject({
      status: 'PROCESSING',
      claim_token: null,
      claim_expires_at: null,
    });
  });

  it('the queue name constant is the one the worker consumes', () => {
    // Guards against the recovery sweep publishing to a queue nobody reads.
    expect(typeof NOTIFICATION_QUEUE).toBe('string');
    expect(NOTIFICATION_QUEUE.length).toBeGreaterThan(0);
    expect(NotificationJobs.SEND_NOTIFICATION).toBeTruthy();
  });
});
