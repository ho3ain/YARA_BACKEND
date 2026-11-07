import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { CommercePolicyService } from './policy.service';

type SafetyPolicy = Record<string, unknown> & {
  warning_required_in_request_flow: boolean;
  notice_text_fa: string | null;
  automatic_emergency_detection: boolean;
  smart_triage: boolean;
  emergency_connection: boolean;
  immediate_response_promise: boolean;
};

/** §10: no detection, no triage, no emergency link, no invented warning text. */
@Injectable()
export class EmergencyNoticeService {
  constructor(private readonly policies: CommercePolicyService) {}

  async notice(
    manager: EntityManager,
    now = new Date(),
  ): Promise<Record<string, unknown>> {
    const policy = await this.policies.effective<SafetyPolicy>(
      manager,
      'safety',
      now,
    );
    return {
      warning_required: policy.warning_required_in_request_flow,
      notice_text_fa: policy.notice_text_fa,
      legal_approval_pending: policy.notice_text_fa === null,
      automatic_emergency_detection: policy.automatic_emergency_detection,
      smart_triage: policy.smart_triage,
      emergency_connection: policy.emergency_connection,
      immediate_response_promise: policy.immediate_response_promise,
      future_capability_requires_medical_legal_operational_approval: true,
    };
  }
}
