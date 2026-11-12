import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PROFESSIONAL_OWNER_SURFACE_KEY } from '../decorators/professional-owner-surface.decorator';
import { ProviderAuthorityService } from '../services/provider-authority.service';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Owner surfaces are reachable before approval; every other professional
 * capability route requires the live canonical authority. No client flag, role
 * claim or stale JWT can substitute for the database decision. */
const OWNER_ONLY_PATH = [
  /^\/provider-registration\/me(?:\/|$)/,
  /^\/provider\/catalog\/active$/,
  /^\/provider\/public-profile\/me$/,
  /^\/professionals\/me(?:\/|$)/,
  /^\/doctor\/profile\/me$/,
  /^\/pharmacist\/profile\/me$/,
  /^\/pharmacist\/profile\/notifications$/,
  /^\/pharmacy\/me$/,
];

/** Non-clinical reference/self-service paths shared with patient accounts.
 * Catalog reads are reference lookups; catalog mutations require live authority.
 * The services that own these paths retain their own current-consent checks. */
const SELF_OR_REFERENCE_PATH = [
  /^\/activities(?:\/|$)/,
  /^\/care-tasks(?:\/|$)/,
  /^\/conditions$/,
  /^\/measurement(?:\/|$)/,
  /^\/medication\/my(?:\/|$)/,
  /^\/medication-adherence(?:\/|$)/,
  /^\/progress(?:\/|$)/,
  /^\/service-catalog(?:\/|$)/,
  /^\/subscriptions\/plans$/,
  /^\/symptoms(?:\/|$)/,
];

const REFERENCE_READ_ONLY_PATH = [/^\/medication\/catalog(?:\/|$)/];

type ProfessionalRequest = {
  user?: AuthenticatedUser;
  method?: string;
  path?: string;
  originalUrl?: string;
  params?: Record<string, string | undefined>;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  professionalAuthorityChecked?: boolean;
};

@Injectable()
export class ProfessionalAuthorityGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authority: ProviderAuthorityService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ProfessionalRequest>();
    const actor = request.user;
    if (
      !actor?.user_id ||
      (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PHARMACIST)
    )
      return true;

    const ownerSurface = this.reflector.getAllAndOverride<boolean>(
      PROFESSIONAL_OWNER_SURFACE_KEY,
      [context.getHandler(), context.getClass()],
    );
    const method = String(request.method ?? '').toUpperCase();
    const path = String(request.path ?? request.originalUrl ?? '').split(
      '?',
    )[0];
    if (
      ownerSurface ||
      OWNER_ONLY_PATH.some((pattern) => pattern.test(path)) ||
      SELF_OR_REFERENCE_PATH.some((pattern) => pattern.test(path)) ||
      (method === 'GET' &&
        REFERENCE_READ_ONLY_PATH.some((pattern) => pattern.test(path)))
    )
      return true;
    if (request.professionalAuthorityChecked) return true;

    const candidate =
      request.params?.serviceTypeId ??
      request.params?.service_type_id ??
      request.query?.service_type_id ??
      request.body?.service_type_id ??
      request.body?.serviceTypeId;
    const serviceTypeId =
      typeof candidate === 'string' && candidate.length > 0 ? candidate : null;
    if (serviceTypeId && !UUID.test(serviceTypeId))
      throw new BadRequestException('SERVICE_TYPE_ID_INVALID');
    const eligible = await this.authority.isEligible(
      actor.user_id,
      serviceTypeId,
    );
    if (!eligible)
      throw new ForbiddenException({
        error_code: 'CURRENT_PROFESSIONAL_AUTHORITY_REQUIRED',
        message:
          'Current canonical identity, credential, account and service authority are required',
        details: { service_type_id: serviceTypeId },
      });
    request.professionalAuthorityChecked = true;
    return true;
  }
}
