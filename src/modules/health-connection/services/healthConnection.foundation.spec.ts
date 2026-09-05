import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { HealthConnectionService } from './healthConnection.service';
import {
  HealthConnectorStatus,
  HealthProvider,
} from '../health-provider.enum';
import type { HealthConnector } from '../entities/health-connector.entity';
import type { DataSource, Repository } from 'typeorm';

/**
 * The promises the health UI makes, checked on the server:
 * a state the device never reported is not invented, samples cannot be written
 * for a connector the user switched off, retries do not duplicate a day of
 * data, and «قطع اتصال» really removes the samples.
 */
function setup(input: {
  connector?: Partial<HealthConnector> | null;
  queryResults?: unknown[];
}) {
  const rows: HealthConnector[] = input.connector
    ? [{ connector_id: 'c1', ...input.connector } as HealthConnector]
    : [];
  const connectors = {
    find: jest.fn().mockResolvedValue(rows),
    findOne: jest.fn().mockResolvedValue(input.connector ? rows[0] : null),
    create: jest.fn((value: HealthConnector) => value),
    save: jest.fn((value: HealthConnector) => Promise.resolve(value)),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const dataSource = {
    query: jest.fn((sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      const next = input.queryResults?.shift();
      return Promise.resolve(next ?? []);
    }),
  };
  const service = new HealthConnectionService(
    connectors as unknown as Repository<HealthConnector>,
    dataSource as unknown as DataSource,
  );
  return { service, connectors, dataSource, queries };
}

describe('health connector state', () => {
  it('answers "never reported" instead of inventing a connection', async () => {
    const { service } = setup({ connector: null });
    const status = await service.status('u1');

    expect(status.supported_data_types.length).toBeGreaterThan(0);
    expect(status.connectors).toHaveLength(
      Object.values(HealthProvider).length,
    );
    for (const connector of status.connectors) {
      expect(connector.reported).toBe(false);
      expect(connector.status).toBe(HealthConnectorStatus.DISCONNECTED);
      expect(connector.observation_count).toBe(0);
      expect(connector.granted_types).toEqual([]);
    }
  });

  it('stores exactly what the device reported, including its error code', async () => {
    const { service, connectors } = setup({ connector: null });
    await service.upsertState('u1', {
      provider: HealthProvider.HEALTH_CONNECT,
      status: HealthConnectorStatus.UNAVAILABLE_ON_BUILD,
      requested_types: ['weight'],
      granted_types: [],
      device_timezone: 'Asia/Tehran',
      error_code: 'SDK_NOT_INSTALLED',
    } as never);

    const saved = connectors.save.mock.calls[0]![0] as HealthConnector;
    expect(saved.status).toBe(HealthConnectorStatus.UNAVAILABLE_ON_BUILD);
    expect(saved.last_error_code).toBe('SDK_NOT_INSTALLED');
    // No sync is stamped for a connector that never synced.
    expect(saved.last_sync_at).toBeUndefined();
  });
});

describe('health observation ingestion', () => {
  it('refuses samples when the account has no connector row', async () => {
    const { service } = setup({ connector: null });
    await expect(
      service.ingest('u1', HealthProvider.HEALTH_CONNECT, {
        observations: [
          {
            data_type: 'weight',
            recorded_at: '2026-09-01T04:00:00.000Z',
            native_id: 'n1',
          },
        ],
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses samples for a connector the device says is disconnected', async () => {
    const { service } = setup({
      connector: { status: HealthConnectorStatus.DISCONNECTED } as never,
    });
    await expect(
      service.ingest('u1', HealthProvider.HEALTH_CONNECT, {
        observations: [
          {
            data_type: 'weight',
            recorded_at: '2026-09-01T04:00:00.000Z',
            native_id: 'n1',
          },
        ],
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('inserts idempotently per native id and counts duplicates as skipped', async () => {
    const { service, queries } = setup({
      connector: { status: HealthConnectorStatus.CONNECTED } as never,
      queryResults: [[{ observation_id: 'o1' }], []],
    });

    const result = await service.ingest('u1', HealthProvider.HEALTH_CONNECT, {
      observations: [
        {
          data_type: 'weight',
          recorded_at: '2026-09-01T04:00:00.000Z',
          source_timezone: 'Asia/Tehran',
          payload: { kg: 72.5 },
          source_unit: 'kg',
          native_id: 'n1',
        },
        {
          data_type: 'weight',
          recorded_at: '2026-09-01T04:00:00.000Z',
          native_id: 'n1',
        },
      ],
    } as never);

    expect(result).toMatchObject({ inserted: 1, skipped: 1 });
    expect(queries[0]!.sql).toContain('ON CONFLICT (connector_id, native_id) DO NOTHING');
    // The row is owned by the calling account, never by a client-supplied id.
    expect(queries[0]!.params[0]).toBe('u1');
  });
});

describe('health observation reads and deletion', () => {
  it('filters by type inside the owner clause', async () => {
    const { service, queries } = setup({ connector: null });
    await service.list('u1', { dataTypes: ['weight', 'height'], limit: 5 });

    const { sql, params } = queries[0]!;
    expect(sql).toContain('WHERE o.user_id = $1');
    expect(sql).toContain('o.data_type = ANY($2::text[])');
    expect(params).toEqual(['u1', ['weight', 'height'], 5]);
  });

  it('clamps a caller-supplied limit instead of dumping the whole record', async () => {
    const { service, queries } = setup({ connector: null });
    await service.list('u1', { limit: 100_000 });
    expect(queries[0]!.params[1]).toBe(500);
  });

  it('deletes the samples when the connector is disconnected', async () => {
    const { service, connectors, queries } = setup({
      connector: { status: HealthConnectorStatus.CONNECTED } as never,
      queryResults: [[{ observation_id: 'o1' }, { observation_id: 'o2' }]],
    });

    const result = await service.disconnect('u1', HealthProvider.HEALTH_CONNECT);

    expect(queries[0]!.sql).toContain('DELETE FROM health.health_observations');
    expect(result.observations_removed).toBe(2);
    expect(result.status).toBe(HealthConnectorStatus.DISCONNECTED);
    expect(connectors.remove).toHaveBeenCalled();
  });

  it('says so when there is nothing to disconnect', async () => {
    const { service } = setup({ connector: null });
    await expect(
      service.disconnect('u1', HealthProvider.HEALTH_CONNECT),
    ).rejects.toBeInstanceOf(HttpException);
  });
});
