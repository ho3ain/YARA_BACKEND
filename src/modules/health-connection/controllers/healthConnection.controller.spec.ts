import { HealthConnectionController } from './healthConnection.controller';
import { HealthConnectionService } from '../services/healthConnection.service';
import { HealthProvider } from '../health-provider.enum';

describe('HealthConnectionController compatibility aliases', () => {
  const actor = { user_id: 'user-1' } as any;
  const dto = { observations: [] } as any;
  let health: { ingest: jest.Mock; disconnect: jest.Mock };
  let controller: HealthConnectionController;

  beforeEach(() => {
    health = {
      ingest: jest.fn().mockResolvedValue({ inserted: 0, skipped: 0 }),
      disconnect: jest.fn().mockResolvedValue({ provider: 'health_connect', observations_removed: 0 }),
    };
    controller = new HealthConnectionController(health as unknown as HealthConnectionService);
  });

  it('keeps the collection ingestion alias and defaults to Health Connect', async () => {
    await controller.ingestLegacy(actor, undefined, dto);

    expect(health.ingest).toHaveBeenCalledWith(
      'user-1',
      HealthProvider.HEALTH_CONNECT,
      dto,
    );
  });

  it('preserves an explicitly selected provider on the legacy route', async () => {
    await controller.ingestLegacy(actor, HealthProvider.APPLE_HEALTH, dto);

    expect(health.ingest).toHaveBeenCalledWith(
      'user-1',
      HealthProvider.APPLE_HEALTH,
      dto,
    );
  });

  it('keeps the existing connector disconnect URL backed by the canonical service', async () => {
    await controller.disconnectConnectorAlias(actor, HealthProvider.HEALTH_CONNECT);

    expect(health.disconnect).toHaveBeenCalledWith(
      'user-1',
      HealthProvider.HEALTH_CONNECT,
    );
  });
});
