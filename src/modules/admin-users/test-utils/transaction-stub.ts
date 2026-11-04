import { DataSource, EntityManager } from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { UserSession } from '../../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../../entities/auth/user-verification-token.entity';

/** Unit collaborator only: it does not claim database transaction/rollback coverage. */
export function transactionStub(
  users: unknown,
  sessions: unknown = {},
  tokens: unknown = {},
): DataSource {
  const manager = {
    getRepository(entity: unknown): unknown {
      if (entity === User) return users;
      if (entity === UserSession) return sessions;
      if (entity === UserVerificationToken) return tokens;
      throw new Error('Unexpected repository requested by unit test');
    },
  } as unknown as EntityManager;
  return {
    transaction: <T>(work: (transaction: EntityManager) => Promise<T>) =>
      work(manager),
  } as unknown as DataSource;
}
