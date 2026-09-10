import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RefillRequest } from 'src/entities/medication/refill-request.entity';
import { Repository } from 'typeorm';
import { PharmacistContextService } from './pharmacistContext.service';

/**
 * OPS-012: every scope in this service derives from the actor's ACTIVE
 * pharmacy-organization membership (via PharmacistContextService) — never
 * from the deprecated `Pharmacist.pharmacy_id` column. Suspending or removing
 * the membership therefore cuts refill access on the actor's next request.
 */
@Injectable()
export class RefillManagementService {
  constructor(
    private readonly pharmacistContext: PharmacistContextService,

    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,
  ) {}

  async getPharmacistRefillRequests(pharmacistUserId: string, status?: string) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

    const qb = this.refillRequestRepo
      .createQueryBuilder('rr')
      .where('rr.pharmacy_id = :pharmacyId', {
        pharmacyId,
      })
      // Repair (OPS-012): the join used the COLUMN name ('rr.patient_medication')
      // but the relation property is `patientMedication` — the list 500'd for
      // every caller. Same line the membership scoping was rewritten in.
      .leftJoinAndSelect('rr.patientMedication', 'pm');

    if (status) qb.andWhere('rr.status = :status', { status });

    qb.orderBy('rr.created_at', 'DESC');

    const data = await qb.getMany();

    return { pharmacy_id: pharmacyId, data };
  }

  async approveRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    const { refill, pharmacyId } = await this.loadScopedRefill(
      pharmacistUserId,
      refillId,
    );

    refill.status = 'APPROVED';
    refill.note = note ?? refill.note ?? null;

    await this.refillRequestRepo.save(refill);

    return { success: true, data: refill, pharmacy_id: pharmacyId };
  }

  async rejectRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    const { refill, pharmacyId } = await this.loadScopedRefill(
      pharmacistUserId,
      refillId,
    );

    refill.status = 'REJECTED';
    refill.note = note ?? refill.note ?? null;

    await this.refillRequestRepo.save(refill);

    return { success: true, data: refill, pharmacy_id: pharmacyId };
  }

  async fulfillRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    const { refill, pharmacyId } = await this.loadScopedRefill(
      pharmacistUserId,
      refillId,
    );

    refill.status = 'FULFILLED';
    refill.note = note ?? refill.note ?? null;

    await this.refillRequestRepo.save(refill);

    return { success: true, data: refill, pharmacy_id: pharmacyId };
  }

  /**
   * The one scoped load: resolve the actor's pharmacy from membership first,
   * then require the refill row to belong to it. A row from another pharmacy
   * is a cross-tenant access attempt — 403, never a silent empty read.
   */
  private async loadScopedRefill(pharmacistUserId: string, refillId: string) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);

    const refill = await this.refillRequestRepo.findOne({
      where: { id: refillId },
    });

    if (!refill) throw new NotFoundException('Refill request not found');

    if (refill.pharmacy_id !== pharmacyId) {
      throw new ForbiddenException('Access denied');
    }

    return { refill, pharmacyId };
  }
}
