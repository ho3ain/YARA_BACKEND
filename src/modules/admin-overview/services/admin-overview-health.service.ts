import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import Redis from 'ioredis';
import { Queue } from 'bullmq';

import { NotificationAttempt } from '../../../entities/notification/notification-attempt.entity';
// The single queue the application actually registers
// (BullModule.registerQueue in NotificationModule). Importing the constant —
// not hardcoding a name — keeps this list honest by construction.
import { NOTIFICATION_QUEUE } from '../../notification/queues/notification.queue';

/**
 * The honest status vocabulary of the dashboard's Platform Health layer.
 * `NOT_AVAILABLE` means the deployment does not configure the capability
 * (e.g. REDIS_HOST unset — Redis is OPTIONAL in this repo) and is NEVER a
 * guess: an unknown state stays unknown, it is never reported as HEALTHY.
 */
export type HealthStatus =
  'HEALTHY' | 'ATTENTION' | 'UNHEALTHY' | 'NOT_AVAILABLE';

export interface AdminOverviewHealthResponse {
  generated_at: string;
  checks: {
    /** Self-evident: this endpoint answering IS the API being up. */
    api: { status: 'HEALTHY'; note: string };
    database: {
      status: HealthStatus;
      latency_ms?: number;
      error?: string;
    };
    redis: {
      status: HealthStatus;
      latency_ms?: number;
      reason?: string;
      error?: string;
    };
    background_jobs: {
      status: HealthStatus;
      /** Real BullMQ job counts per known queue (Redis-backed). */
      queues?: Array<{
        name: string;
        failed: number;
        waiting: number;
        delayed: number;
        active: number;
      }>;
      reason?: string;
      error?: string;
    };
    notifications: {
      status: HealthStatus;
      window_hours: number;
      /** Real aggregate over notification_attempts in the window. */
      total: number;
      failed: number;
      dead_lettered: number;
      /** Present only when the aggregate itself failed (UNHEALTHY). */
      error?: string;
    };
  };
}

/** The queues the application actually registers (BullModule.registerQueue). */
const KNOWN_QUEUES = [NOTIFICATION_QUEUE];

/**
 * DASHBOARD UPGRADE — REAL platform health for the admin dashboard.
 *
 * Every check measures something true about the running deployment:
 *   - api:          self-evident — the endpoint answering proves the process,
 *                   the router and the auth pipeline are alive;
 *   - database:     a live `SELECT 1` through the app's own DataSource, with
 *                   the measured round-trip latency;
 *   - redis:        a real `PING` on a lazily-created ioredis client when
 *                   REDIS_HOST is configured. Redis is OPTIONAL in this repo
 *                   (queue.module.ts) — when it is not configured the check
 *                   reports NOT_AVAILABLE, never a guessed HEALTHY;
 *   - background_jobs: real BullMQ `getJobCounts` for the queues the app
 *                   registers. ATTENTION when any queue reports failed > 0;
 *   - notifications: real counts of notification_attempts in the last 24h —
 *                   FAILED/DEAD_LETTERED attempts surface as ATTENTION.
 *
 * No check invents a value: errors are reported as UNHEALTHY with the error
 * reason, unconfigured capabilities as NOT_AVAILABLE with the reason.
 *
 * The endpoint is read-only and contains no PII (statuses + counts), so no
 * audit row is written — the same reasoning AdminOverviewService documents.
 */
@Injectable()
export class AdminOverviewHealthService implements OnModuleDestroy {
  private readonly logger = new Logger(AdminOverviewHealthService.name);
  private redisClient: Redis | null = null;
  private queueHandles: Queue[] | null = null;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(NotificationAttempt)
    private readonly attempts: Repository<NotificationAttempt>,
  ) {}

  async health(): Promise<AdminOverviewHealthResponse> {
    const [database, redis, backgroundJobs, notifications] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkBackgroundJobs(),
      this.checkNotifications(),
    ]);

    return {
      generated_at: new Date().toISOString(),
      checks: {
        api: {
          status: 'HEALTHY',
          note: 'self-report: this response being served proves the API process is up',
        },
        database,
        redis,
        background_jobs: backgroundJobs,
        notifications,
      },
    };
  }

  private async checkDatabase(): Promise<
    AdminOverviewHealthResponse['checks']['database']
  > {
    const started = Date.now();
    try {
      await this.dataSource.query('SELECT 1');
      return { status: 'HEALTHY', latency_ms: Date.now() - started };
    } catch (error) {
      return {
        status: 'UNHEALTHY',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async checkRedis(): Promise<
    AdminOverviewHealthResponse['checks']['redis']
  > {
    if (!process.env.REDIS_HOST) {
      return {
        status: 'NOT_AVAILABLE',
        reason:
          'REDIS_HOST is not configured (Redis is optional in this deployment)',
      };
    }
    const started = Date.now();
    try {
      const client = this.getRedisClient();
      const pong = await client.ping();
      if (pong !== 'PONG') {
        return {
          status: 'UNHEALTHY',
          error: `unexpected PING answer: ${pong}`,
        };
      }
      return { status: 'HEALTHY', latency_ms: Date.now() - started };
    } catch (error) {
      return {
        status: 'UNHEALTHY',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async checkBackgroundJobs(): Promise<
    AdminOverviewHealthResponse['checks']['background_jobs']
  > {
    if (!process.env.REDIS_HOST) {
      return {
        status: 'NOT_AVAILABLE',
        reason: 'REDIS_HOST is not configured — BullMQ queues are not wired',
      };
    }
    try {
      const queues = await Promise.all(
        this.getQueueHandles().map(async (queue) => {
          const counts = await queue.getJobCounts(
            'failed',
            'waiting',
            'delayed',
            'active',
          );
          return {
            name: queue.name,
            failed: counts.failed ?? 0,
            waiting: counts.waiting ?? 0,
            delayed: counts.delayed ?? 0,
            active: counts.active ?? 0,
          };
        }),
      );
      const status: HealthStatus = queues.some((q) => q.failed > 0)
        ? 'ATTENTION'
        : 'HEALTHY';
      return { status, queues };
    } catch (error) {
      return {
        status: 'UNHEALTHY',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async checkNotifications(): Promise<
    AdminOverviewHealthResponse['checks']['notifications']
  > {
    const windowHours = 24;
    const from = new Date(Date.now() - windowHours * 60 * 60 * 1000);
    try {
      const [total, failed, deadLettered] = await Promise.all([
        this.attempts
          .createQueryBuilder('na')
          .where('na.created_at >= :from', { from })
          .getCount(),
        this.attempts
          .createQueryBuilder('na')
          .where('na.created_at >= :from', { from })
          .andWhere('na.status = :status', { status: 'FAILED' })
          .getCount(),
        this.attempts
          .createQueryBuilder('na')
          .where('na.created_at >= :from', { from })
          .andWhere('na.status = :status', { status: 'DEAD_LETTERED' })
          .getCount(),
      ]);
      return {
        status: failed + deadLettered > 0 ? 'ATTENTION' : 'HEALTHY',
        window_hours: windowHours,
        total,
        failed,
        dead_lettered: deadLettered,
      };
    } catch (error) {
      return {
        status: 'UNHEALTHY',
        window_hours: windowHours,
        total: 0,
        failed: 0,
        dead_lettered: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Lazily-created shared ioredis client (ping target).
   *
   * The offline queue is left ENABLED (ioredis default) on purpose: the very
   * first PING is issued while the connection is still being established, and
   * disabling the queue would make that first call fail spuriously. With the
   * queue on, the PING flushes once connected, and a Redis that never comes
   * up still fails bounded — connectTimeout then commandTimeout (2s each).
   */
  private getRedisClient(): Redis {
    if (!this.redisClient) {
      this.redisClient = new Redis({
        host: process.env.REDIS_HOST,
        port: Number(process.env.REDIS_PORT) || 6379,
        // A health check must fail fast, never hang the dashboard.
        connectTimeout: 2000,
        commandTimeout: 2000,
        maxRetriesPerRequest: 1,
        lazyConnect: false,
      });
    }
    return this.redisClient;
  }

  /** Lazily-created BullMQ queue handles for the app's known queues. */
  private getQueueHandles(): Queue[] {
    if (!this.queueHandles) {
      const connection = {
        host: process.env.REDIS_HOST,
        port: Number(process.env.REDIS_PORT) || 6379,
      };
      this.queueHandles = KNOWN_QUEUES.map(
        (name) =>
          new Queue(name, {
            connection,
            // getJobCounts only — no blocking workers here.
            blockingConnection: false,
          }),
      );
    }
    return this.queueHandles;
  }

  async onModuleDestroy(): Promise<void> {
    await this.redisClient?.quit().catch(() => this.redisClient?.disconnect());
    await Promise.all(
      (this.queueHandles ?? []).map((queue) =>
        queue.close().catch(() => undefined),
      ),
    );
    this.logger.debug('health-check clients closed');
  }
}
