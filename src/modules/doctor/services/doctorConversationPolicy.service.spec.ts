import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import type { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { DoctorConversationPolicy } from './doctorConversationPolicy.service';

describe('DoctorConversationPolicy expiry and revocation boundary (F-022)', () => {
  const doctor: AuthenticatedUser = {
    sub: 'doc-user',
    user_id: 'doc-user',
    role: UserRole.DOCTOR,
  };
  const patient: AuthenticatedUser = {
    sub: 'pat-user',
    user_id: 'pat-user',
    role: UserRole.PATIENT,
  };
  const ticket = {
    conversation_id: 'conv-1',
    type: 'doctor_patient',
    opened_by: 'pat-user',
  } as ChatConversation;

  function build(conn: Record<string, unknown> | null) {
    const connections = {
      findOne: jest.fn(() => Promise.resolve(conn)),
    };
    const policy = new DoctorConversationPolicy(
      connections as never,
      {
        findOne: jest.fn(() =>
          Promise.resolve({ user_id: 'u', status: 'active' }),
        ),
      } as never,
      {
        findOne: jest.fn(() => Promise.resolve({ patient_id: 'pat-profile' })),
      } as never,
      {} as never,
      { staffOrganizationIds: jest.fn(() => Promise.resolve([])) } as never,
      {
        loadForUser: jest.fn(() =>
          Promise.resolve([
            'doctor.conversation.read',
            'doctor.conversation.send',
          ]),
        ),
      } as never,
      {} as never,
      { log: jest.fn(() => Promise.resolve(undefined)) } as never,
    );
    return { policy, connections };
  }

  it('denies doctor read/reply when doctor connection has expired', async () => {
    const { policy } = build({
      acceptor_account_id: 'doc-user',
      target_person_id: 'pat-profile',
      connection_type: ConnectionType.DOCTOR,
      status: ConnectionStatus.ACTIVE,
      revoked_at: null,
      expires_at: new Date(Date.now() - 1000),
    });
    await expect(policy.enforce(doctor, ticket, 'read')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      policy.enforce(doctor, ticket, 'reply'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('denies patient reply when doctor connection is revoked even if status row is stale', async () => {
    const { policy } = build({
      acceptor_account_id: 'doc-user',
      target_person_id: 'pat-profile',
      connection_type: ConnectionType.DOCTOR,
      status: ConnectionStatus.ACTIVE,
      revoked_at: new Date(Date.now() - 1000),
      expires_at: null,
    });
    await expect(
      policy.enforce(patient, ticket, 'reply'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
