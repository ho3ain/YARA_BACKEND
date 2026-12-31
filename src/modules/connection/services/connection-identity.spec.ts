import { ConnectionService } from './connection.service';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';

function makeService(rows: Record<string, unknown>[], patientRows: unknown[]) {
  const queryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([rows, rows.length]),
  };
  const repository = { createQueryBuilder: jest.fn(() => queryBuilder) };
  const dataSource = {
    getRepository: jest.fn(() => repository),
    query: jest.fn((sql: string) => {
      if (sql.includes('user_profiles.patients')) return Promise.resolve(patientRows);
      return Promise.resolve([]);
    }),
  };
  const service = new ConnectionService(
    repository as never,
    {} as never,
    {} as never,
    dataSource as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, dataSource };
}

describe('connection canonical identity projection', () => {
  it('projects target_user_id from the patient auth user, not target_person_id', async () => {
    const connection = {
      id: 'connection-1',
      requester_person_id: 'patient-profile-1',
      acceptor_account_id: 'caregiver-user-1',
      acceptor_person_id: 'caregiver-profile-1',
      target_person_id: 'patient-profile-1',
      connection_type: ConnectionType.CAREGIVER,
      permissions: ['book_appointments'],
      status: ConnectionStatus.ACTIVE,
    };
    const { service, dataSource } = makeService(
      [connection],
      [
        {
          id: 'patient-profile-1',
          user_id: 'patient-auth-user-1',
          first_name: 'Patient',
          last_name: 'One',
        },
      ],
    );

    const result = await service.list(
      { accountId: 'caregiver-user-1', personId: null },
      {},
    );
    expect(result.items[0]).toMatchObject({
      target_person_id: 'patient-profile-1',
      target_user_id: 'patient-auth-user-1',
      counterparty_display_name: 'Patient One',
    });
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('user_profiles.patients'),
      [['patient-profile-1']],
    );
  });

  it('returns null rather than substituting a profile id when the auth mapping is missing', async () => {
    const connection = {
      id: 'connection-2',
      requester_person_id: 'patient-profile-2',
      acceptor_account_id: 'caregiver-user-2',
      acceptor_person_id: 'caregiver-profile-2',
      target_person_id: 'patient-profile-2',
      connection_type: ConnectionType.CAREGIVER,
      permissions: ['book_appointments'],
      status: ConnectionStatus.ACTIVE,
    };
    const { service } = makeService([connection], []);
    const result = await service.list(
      { accountId: 'caregiver-user-2', personId: null },
      {},
    );
    expect(result.items[0].target_person_id).toBe('patient-profile-2');
    expect(result.items[0].target_user_id).toBeNull();
  });
});
