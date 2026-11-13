import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ServiceCase } from '../entities/service-case.entity';
import { CaseAccessPolicyService } from '../services/access-policy.service';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type CaseRequest = {
  user?: AuthenticatedUser;
  path?: string;
  originalUrl?: string;
  params?: Record<string, string | undefined>;
  query?: Record<string, unknown>;
};

/** F-002 sidepath choke point. Case-scoped professional reads, writes,
 * transitions, reports and unsupported-capability routes cannot bypass the
 * live, scoped consent + current service authority boundary. Patient-owned
 * routes keep their separate ownership checks. */
@Injectable()
export class CaseConsentGuard implements CanActivate {
  constructor(
    private readonly rls: RlsContextService,
    private readonly access: CaseAccessPolicyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CaseRequest>();
    const actor = request.user;
    if (
      !actor?.user_id ||
      (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PHARMACIST)
    )
      return true;

    const path = String(request.path ?? request.originalUrl ?? '').split(
      '?',
    )[0];
    const raw =
      request.params?.caseId ??
      (path.endsWith('/intake-summary') || !path.includes('/data-sharing')
        ? (request.params?.case_id ?? request.params?.id)
        : request.params?.id) ??
      request.query?.caseId ??
      request.query?.case_id;
    if (typeof raw !== 'string' || !raw) return true;
    if (!UUID.test(raw)) throw new ForbiddenException('CASE_ID_INVALID');

    const operation = path.includes('/messages')
      ? 'messages'
      : path.includes('/attachments') || path.includes('/health-records')
        ? 'attachments'
        : 'question';
    const requireAssignment = !/\/accept$/.test(path);

    await this.rls.withService('pharmacist-ops', async (manager) => {
      const serviceCase = await manager.getRepository(ServiceCase).findOne({
        where: { case_id: raw },
        lock: { mode: 'pessimistic_read' },
      });
      if (!serviceCase)
        throw new ForbiddenException('CASE_NOT_FOUND_OR_HIDDEN');
      await this.access.requireClinicalAccess(
        manager,
        { ...actor, sub: actor.user_id },
        serviceCase,
        operation,
        { requireAssignment },
      );
    });
    return true;
  }
}
