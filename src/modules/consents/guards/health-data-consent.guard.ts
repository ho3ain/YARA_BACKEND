import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import { ConsentPurpose } from '../consent-purpose.enum';
import { ConsentService } from '../services/consent.service';

/**
 * Blocks a route unless the account granted HEALTH_DATA.
 *
 * A guard rather than a line inside each service, because the same rule has to
 * hold on several outbound surfaces (progress share codes, care-network
 * requests, connector sync) — a rule copy-pasted into three services is a rule
 * one of them will eventually forget.
 *
 * The answer is machine-readable so the client can send the user straight to the
 * consent row instead of showing a dead error dialog.
 */
@Injectable()
export class HealthDataConsentGuard implements CanActivate {
  constructor(private readonly consents: ConsentService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { user_id?: string } }>();

    const userId = request.user?.user_id;
    if (!userId) {
      throw new ForbiddenException({ code: 'HEALTH_DATA_CONSENT_REQUIRED' });
    }

    const granted = await this.consents.isGranted(
      userId,
      ConsentPurpose.HEALTH_DATA,
    );
    if (!granted) {
      throw new ForbiddenException({
        code: 'HEALTH_DATA_CONSENT_REQUIRED',
        purpose: ConsentPurpose.HEALTH_DATA,
      });
    }
    return true;
  }
}
