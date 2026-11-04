import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  Inject,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import {
  MAIL_TRANSPORT,
  maskEmail,
  type MailTransport,
} from '../../progress/mail/mail-transport.interface';
import { AccountActor } from '../actor.decorator';
import { readExportPolicy } from '../account-data.config';
import { DataExportJob } from '../entities/data-export-job.entity';
import { DataExportStatus } from '../data-export-status.enum';
import { ExportStatusDto } from '../dto/export-status.dto';
import { buildCsv } from './csvBuilder.service';
import { DataInventoryService } from './dataInventory.service';

import { renderMessage } from 'src/common/i18n/message-catalog';

/**
 * Exporting the account's own data as CSV, with the quota enforced here.
 *
 * Rules that make the limit real rather than decorative:
 *   - the job row is written *before* anything is sent, so a client that
 *     disconnects mid-request still spent the allowance and a crashed worker
 *     cannot be talked into a free retry;
 *   - `pending` and `sent` spend the allowance, `failed` does not — the user is
 *     never charged for our own transport failing;
 *   - a second per-IP window limits reinstall-and-repeat for guests, since a
 *     fresh install is a fresh principal (documented in `DevicePrincipal`);
 *   - an empty result is reported as `no_data` instead of mailing a file of
 *     headers and calling it a backup;
 *   - delivery failure marks the job `failed` with the transport's own error and
 *     answers 503, so the UI shows "we could not send it" rather than "check
 *     your inbox".
 */
@Injectable()
export class DataExportService {
  private readonly logger = new Logger(DataExportService.name);

  constructor(
    @InjectRepository(DataExportJob)
    private readonly jobs: Repository<DataExportJob>,
    private readonly inventory: DataInventoryService,
    private readonly dataSource: DataSource,
    @Inject(MAIL_TRANSPORT)
    private readonly mail: MailTransport,
  ) {}

  async status(actor: AccountActor): Promise<ExportStatusDto> {
    const policy = readExportPolicy();
    const limit =
      actor.kind === 'device' ? policy.guestLimit : policy.accountLimit;
    const used = await this.countSpendable(actor);
    const lastSent = await this.lastActivityAt(actor);
    const remaining = Math.max(0, limit - used);

    const cooldownLeft =
      lastSent && policy.cooldownSec > 0
        ? Math.max(
            0,
            Math.ceil(
              (lastSent.getTime() + policy.cooldownSec * 1000 - Date.now()) /
                1000,
            ),
          )
        : 0;

    let reason: ExportStatusDto['reason'] = 'ok';
    if (remaining <= 0) reason = 'limit_reached';
    else if (cooldownLeft > 0) reason = 'cooldown';

    return {
      identity: actor.kind === 'device' ? 'device' : 'account',
      used,
      limit,
      remaining,
      allowed: reason === 'ok',
      reason,
      retry_after:
        cooldownLeft > 0
          ? new Date(Date.now() + cooldownLeft * 1000).toISOString()
          : null,
      requires_registration: actor.kind === 'device' && remaining <= 0,
    };
  }

  async request(
    actor: AccountActor,
    email: string,
    ip: string | null,
  ): Promise<{
    export_id: string;
    status: DataExportStatus;
    masked_to: string;
    row_count: number;
    delivered: boolean;
    transport: string;
    status_after: ExportStatusDto;
  }> {
    const policy = readExportPolicy();

    const gate = await this.status(actor);
    if (gate.reason === 'limit_reached') {
      throw new HttpException(
        {
          code: 'EXPORT_LIMIT_REACHED',
          requires_registration: gate.requires_registration,
          limit: gate.limit,
        },
        429,
      );
    }
    if (gate.reason === 'cooldown') {
      throw new HttpException(
        { code: 'EXPORT_COOLDOWN', retry_after: gate.retry_after },
        429,
      );
    }

    if (ip && (await this.ipThrottled(ip, policy))) {
      throw new HttpException({ code: 'EXPORT_IP_THROTTLED' }, 429);
    }

    const owners =
      actor.kind === 'user'
        ? await this.inventory.resolveOwners(actor.user_id)
        : { user_id: '', patient_ids: [] as string[] };

    const sections = await this.inventory.rows(owners);
    const rowCount = sections.reduce(
      (sum, section) => sum + section.rows.length,
      0,
    );
    if (rowCount === 0) {
      throw new BadRequestException({
        code: 'NO_DATA_TO_EXPORT',
        message:
          actor.kind === 'device'
            ? 'This installation has no account data on the server yet'
            : 'No stored rows to export for this account',
      });
    }

    const job = await this.jobs.save(
      this.jobs.create({
        user_id: actor.kind === 'user' ? actor.user_id : null,
        principal_id: actor.kind === 'device' ? actor.principal_id : null,
        recipient_email: email.trim().toLowerCase(),
        format: 'csv',
        status: DataExportStatus.PENDING,
        row_count: rowCount,
        request_ip: ip,
      }),
    );

    const csv = buildCsv(sections, {
      product: 'YARA',
      generated_at: new Date().toISOString(),
      tables: String(sections.length),
      rows: String(rowCount),
    });

    let delivered = false;
    try {
      const language =
        actor.kind === 'user'
          ? await this.accountLanguage(actor.user_id)
          : null;
      const result = await this.mail.send({
        to: job.recipient_email,
        subject: renderMessage(language, 'export.subject'),
        text: renderMessage(language, 'export.body', {
          rows: rowCount,
          tables: sections.length,
        }),
        attachments: [
          {
            filename: `yara-export-${job.export_id}.csv`,
            content: Buffer.from(csv, 'utf8'),
            contentType: 'text/csv',
          },
        ],
        requestId: job.export_id,
      });
      delivered = result.accepted && this.mail.name !== 'logging';

      if (!result.accepted)
        throw new Error(result.error ?? 'transport refused');
      job.status = DataExportStatus.SENT;
      job.completed_at = new Date();
      await this.jobs.save(job);
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error(`export ${job.export_id} failed: ${message}`);
      job.status = DataExportStatus.FAILED;
      job.error_code = 'MAIL_REFUSED';
      await this.jobs.save(job);
      throw new ServiceUnavailableException({
        code: 'EXPORT_DELIVERY_FAILED',
        export_id: job.export_id,
      });
    }

    return {
      export_id: job.export_id,
      status: job.status,
      masked_to: maskEmail(job.recipient_email),
      row_count: rowCount,
      delivered,
      transport: this.mail.name,
      status_after: await this.status(actor),
    };
  }

  async getJob(actor: AccountActor, exportId: string): Promise<DataExportJob> {
    const builder = this.jobs
      .createQueryBuilder('job')
      .where('job.export_id = :exportId', { exportId });

    if (actor.kind === 'user') {
      builder.andWhere('job.user_id = :owner', { owner: actor.user_id });
    } else {
      builder.andWhere('job.principal_id = :owner', {
        owner: actor.principal_id,
      });
    }

    const job = await builder.getOne();
    if (!job) {
      throw new HttpException({ code: 'EXPORT_NOT_FOUND' }, 404);
    }
    return job;
  }

  /** Jobs that spend the allowance: everything that is not a transport failure. */
  private async countSpendable(actor: AccountActor): Promise<number> {
    const builder = this.jobs
      .createQueryBuilder('job')
      .where('job.status <> :failed', { failed: DataExportStatus.FAILED });

    if (actor.kind === 'user') {
      builder.andWhere('job.user_id = :owner', { owner: actor.user_id });
    } else {
      builder.andWhere('job.principal_id = :owner', {
        owner: actor.principal_id,
      });
    }

    return builder.getCount();
  }

  private async lastActivityAt(actor: AccountActor): Promise<Date | null> {
    const builder = this.jobs
      .createQueryBuilder('job')
      .select('MAX(job.created_at)', 'at')
      .where('job.status <> :failed', { failed: DataExportStatus.FAILED });

    if (actor.kind === 'user') {
      builder.andWhere('job.user_id = :owner', { owner: actor.user_id });
    } else {
      builder.andWhere('job.principal_id = :owner', {
        owner: actor.principal_id,
      });
    }

    const raw = await builder.getRawOne<{ at: string | null }>();
    return raw?.at ? new Date(raw.at) : null;
  }

  /**
   * Coarse per-IP window over the same table. Stored as a hash next to the job
   * (`request_ip`), which is enough to count one client hammering the endpoint
   * and not enough to profile a person.
   */
  /**
   * The language of the *account*, not of the mailbox the file is sent to: the
   * preference is stored on the signed-in user (SET-010) and a device principal
   * that has not linked an account yet has no preference to honour.
   */
  private async accountLanguage(userId: string): Promise<string | null> {
    const rows = await this.dataSource.query<
      [{ preferred_language: string | null }]
    >(
      `SELECT preferred_language::text AS preferred_language
         FROM auth.users WHERE user_id = $1`,
      [userId],
    );
    return rows[0]?.preferred_language ?? null;
  }

  private async ipThrottled(
    ip: string,
    policy: ReturnType<typeof readExportPolicy>,
  ): Promise<boolean> {
    if (policy.ipLimitPerWindow <= 0) return false;

    const since = new Date(Date.now() - policy.ipWindowSec * 1000);
    const [{ count }] = await this.dataSource.query<[{ count: string }]>(
      `SELECT COUNT(*)::text AS count FROM auth.data_export_jobs
        WHERE request_ip = $1 AND created_at >= $2`,
      [ip, since],
    );
    return Number(count) >= policy.ipLimitPerWindow;
  }
}
