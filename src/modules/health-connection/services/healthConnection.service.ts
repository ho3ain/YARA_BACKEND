import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';

import { HealthConnector } from '../entities/health-connector.entity';
import {
  HealthConnectorStatus,
  HealthProvider,
  SUPPORTED_DATA_TYPES,
} from '../health-provider.enum';
import {
  HealthObservationInputDto,
  IngestHealthObservationsDto,
  UpdateHealthConnectorDto,
} from '../dto/health-connection.dto';

/**
 * Health-connector state and the samples a device chose to share.
 *
 * The division of labour is the point, and it is written down because this is
 * where these integrations usually get faked:
 *
 *   - the DEVICE answers permission questions. Only the OS can say whether
 *     Health Connect access is granted, and the app is the only place that knows
 *     whether the SDK is even compiled into the build. So `PATCH /health/connector`
 *     records what the client observed; the server never fabricates a status and
 *     never infers one from the presence of rows;
 *   - the SERVER owns ownership, dedupe and history: every row is keyed to the
 *     calling account, a `(connector_id, native_id)` unique constraint makes
 *     retries idempotent, and the sync cursor makes it cheap. Nothing can be
 *     written "as another user" — the connector row is looked up by
 *     `(user_id, provider)`, not by a client-supplied connector id.
 *
 * Consent: ingestion sits behind `HealthDataConsentGuard`, so revoking
 * HEALTH_DATA on the legal screen stops the sync at the API boundary and not
 * merely in the UI.
 */
@Injectable()
export class HealthConnectionService {
  private readonly logger = new Logger(HealthConnectionService.name);

  constructor(
    @InjectRepository(HealthConnector)
    private readonly connectors: Repository<HealthConnector>,
    private readonly dataSource: DataSource,
  ) {}

  /** What this account's connectors look like — including "never connected". */
  async status(userId: string) {
    const rows = await this.connectors.find({
      where: { user_id: userId, provider: In(Object.values(HealthProvider)) },
    });

    const byProvider = new Map(rows.map((row) => [row.provider, row]));

    return {
      supported_data_types: SUPPORTED_DATA_TYPES,
      connectors: Object.values(HealthProvider).map((provider) => {
        const row = byProvider.get(provider);
        return {
          provider,
          // `never_reported` is explicit: "the app has never told us anything"
          // is a different sentence from "the user disconnected it".
          status: row?.status ?? HealthConnectorStatus.DISCONNECTED,
          reported: !!row,
          requested_types: row?.requested_types ?? [],
          granted_types: row?.granted_types ?? [],
          last_sync_at: row?.last_sync_at
            ? row.last_sync_at.toISOString()
            : null,
          observation_count: row?.observation_count ?? 0,
          error_code: row?.last_error_code ?? null,
          device_timezone: row?.device_timezone ?? null,
        };
      }),
    };
  }

  async upsertState(
    userId: string,
    dto: UpdateHealthConnectorDto,
  ): Promise<HealthConnector> {
    const row =
      (await this.connectors.findOne({
        where: { user_id: userId, provider: dto.provider },
      })) ??
      this.connectors.create({
        user_id: userId,
        provider: dto.provider,
        status: HealthConnectorStatus.DISCONNECTED,
        requested_types: [],
        granted_types: [],
        observation_count: 0,
      });

    row.status = dto.status;
    if (dto.requested_types) row.requested_types = dto.requested_types;
    if (dto.granted_types) row.granted_types = dto.granted_types;
    if (dto.device_timezone) row.device_timezone = dto.device_timezone;
    row.last_error_code = dto.error_code ?? null;

    if (dto.status === HealthConnectorStatus.CONNECTED) {
      row.last_sync_at = new Date();
    }

    return this.connectors.save(row);
  }

  /**
   * Bulk insert of device-reported samples. Idempotent by `(connector_id,
   * native_id)`; the returned counts are what the client shows as "N synced",
   * so a retry after a timeout cannot report more data than exists.
   */
  async ingest(
    userId: string,
    provider: HealthProvider,
    dto: IngestHealthObservationsDto,
  ): Promise<{ inserted: number; skipped: number; synced_at: string }> {
    const connector = await this.connectors.findOne({
      where: { user_id: userId, provider },
    });

    if (!connector) {
      throw new NotFoundException({ code: 'CONNECTOR_NOT_CONNECTED' });
    }
    if (
      connector.status !== HealthConnectorStatus.CONNECTED &&
      connector.status !== HealthConnectorStatus.SYNCING
    ) {
      // Writing samples for a connector the device says is disconnected would
      // create rows the user believes were deleted.
      throw new BadRequestException({
        code: 'CONNECTOR_NOT_READY',
        status: connector.status,
      });
    }

    let inserted = 0;
    const now = new Date();

    for (const sample of dto.observations) {
      const result = await this.dataSource.query(
        `INSERT INTO health.health_observations
            (observation_id, user_id, connector_id, data_type, recorded_at,
             source_timezone, payload, source_unit, native_id, created_at)
         VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (connector_id, native_id) DO NOTHING
         RETURNING observation_id`,
        [
          userId,
          connector.connector_id,
          sample.data_type,
          sample.recorded_at,
          sample.source_timezone,
          JSON.stringify(sample.payload ?? {}),
          sample.source_unit ?? null,
          sample.native_id,
          now,
        ],
      );
      inserted += (result?.length ?? 0) > 0 ? 1 : 0;
    }

    connector.observation_count += inserted;
    connector.last_sync_at = now;
    connector.status = HealthConnectorStatus.CONNECTED;
    connector.last_error_code = null;
    await this.connectors.save(connector);

    this.logger.log(
      `health sync ${provider} for ${userId}: ${inserted} inserted, ${dto.observations.length - inserted} duplicate`,
    );

    return {
      inserted,
      skipped: dto.observations.length - inserted,
      synced_at: now.toISOString(),
    };
  }

  async list(
    userId: string,
    options: { dataTypes?: string[]; since?: string; limit?: number },
  ) {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const params: unknown[] = [userId];
    let where = 'WHERE o.user_id = $1';

    if (options.since) {
      params.push(options.since);
      where += ` AND o.recorded_at >= $${params.length}`;
    }
    if (options.dataTypes && options.dataTypes.length > 0) {
      params.push(options.dataTypes);
      where += ` AND o.data_type = ANY($${params.length}::text[])`;
    }
    params.push(limit);

    const rows = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT o.observation_id, o.data_type, o.recorded_at, o.source_timezone,
              o.payload, o.source_unit, c.provider
         FROM health.health_observations o
         JOIN health.health_connectors c ON c.connector_id = o.connector_id
         ${where}
        ORDER BY o.recorded_at DESC
        LIMIT $${params.length}`,
      params,
    );

    return { observations: rows, count: rows.length };
  }

  /**
   * Disconnecting deletes the connector and every sample it brought in.
   *
   * That is the promise the UI makes («قطع اتصال»), and keeping the rows while
   * showing "disconnected" would leave health data on the server that the user
   * believes they removed. The count is returned so the client can say how much
   * went, in the confirmation dialog as well as after.
   */
  async disconnect(userId: string, provider: HealthProvider) {
    const connector = await this.connectors.findOne({
      where: { user_id: userId, provider },
    });
    if (!connector) {
      throw new HttpException({ code: 'CONNECTOR_NOT_FOUND' }, 404);
    }

    const removed = await this.dataSource.query(
      `DELETE FROM health.health_observations WHERE connector_id = $1 RETURNING observation_id`,
      [connector.connector_id],
    );
    await this.connectors.remove(connector);

    return {
      provider,
      observations_removed: Array.isArray(removed) ? removed.length : 0,
      status: HealthConnectorStatus.DISCONNECTED,
    };
  }
}
