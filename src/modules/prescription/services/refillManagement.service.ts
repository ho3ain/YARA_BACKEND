import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RefillRequest } from 'src/entities/medication/refill-request.entity';
import { Repository } from 'typeorm';
import { PharmacistContextService } from './pharmacistContext.service';

@Injectable()
export class RefillManagementService {
  constructor(
    private readonly pharmacistContext: PharmacistContextService,

    @InjectRepository(RefillRequest)
    private readonly refillRequestRepo: Repository<RefillRequest>,
  ) {}

  async getPharmacistRefillRequests(pharmacistUserId: string, status?: string) {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);

    const qb = this.refillRequestRepo
      .createQueryBuilder('rr')
      .where('rr.pharmacy_id = :pharmacyId', {
        pharmacyId: pharmacist.pharmacy_id,
      })
      .leftJoinAndSelect('rr.patient_medication', 'pm');

    if (status) qb.andWhere('rr.status = :status', { status });

    qb.orderBy('rr.created_at', 'DESC');

    const data = await qb.getMany();

    return { pharmacist_id: pharmacistUserId, data };
  }

  async approveRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);

    const refill = await this.refillRequestRepo.findOne({
      where: { id: refillId },
    });

    if (!refill) throw new NotFoundException('Refill request not found');

    if (refill.pharmacy_id !== pharmacist.pharmacy_id) {
      throw new ForbiddenException('Access denied');
    }

    refill.status = 'APPROVED';
    refill.note = note ?? refill.note ?? null;

    await this.refillRequestRepo.save(refill);

    return { success: true, data: refill };
  }

  async rejectRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);

    const refill = await this.refillRequestRepo.findOne({
      where: { id: refillId },
    });

    if (!refill) throw new NotFoundException('Refill request not found');

    if (refill.pharmacy_id !== pharmacist.pharmacy_id) {
      throw new ForbiddenException('Access denied');
    }

    refill.status = 'REJECTED';
    refill.note = note ?? refill.note ?? null;

    await this.refillRequestRepo.save(refill);

    return { success: true, data: refill };
  }

  async fulfillRefill(
    pharmacistUserId: string,
    refillId: string,
    note?: string,
  ) {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(pharmacistUserId);

    const refill = await this.refillRequestRepo.findOne({
      where: { id: refillId },
    });

    if (!refill) throw new NotFoundException('Refill request not found');

    if (refill.pharmacy_id !== pharmacist.pharmacy_id) {
      throw new ForbiddenException('Access denied');
    }

    refill.status = 'FULFILLED';
    refill.note = note ?? refill.note ?? null;

    await this.refillRequestRepo.save(refill);

    return { success: true, data: refill };
  }
}
