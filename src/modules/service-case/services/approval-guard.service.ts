import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ApprovalStatusHolder {
  approval_status?: string | null;
  status?: string | null;
}

/**
 * Separates engineering validation from product/legal approval. In production
 * an `engineering_validated` row is NOT enough to serve pricing, forms, SLA,
 * policy or consent wording. No approval value is invented here.
 */
@Injectable()
export class ApprovalGuardService {
  constructor(private readonly config: ConfigService) {}

  private production(): boolean {
    return this.config.get<string>('NODE_ENV') === 'production';
  }

  assertProductApproved(entity: ApprovalStatusHolder, code: string): void {
    if (this.production() && entity.approval_status !== 'product_approved') {
      throw new ForbiddenException(`${code}: PRODUCT_APPROVAL_REQUIRED`);
    }
  }

  assertLegalApproved(entity: ApprovalStatusHolder, code: string): void {
    if (this.production() && entity.approval_status !== 'legal_approved') {
      throw new ForbiddenException(`${code}: LEGAL_APPROVAL_REQUIRED`);
    }
  }

  assertActiveProductPolicy(entity: ApprovalStatusHolder): void {
    if (this.production() && entity.status !== 'active') {
      throw new ForbiddenException('POLICY_NOT_ACTIVE');
    }
    this.assertProductApproved(entity, 'POLICY_NOT_PRODUCT_APPROVED');
  }
}
