import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';

@Injectable()
export class PharmacistContextService {
  constructor(
    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,
  ) {}

  async getPharmacist(userId: string) {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id: userId },
      select: ['user_id', 'pharmacy_id'],
    });

    if (!pharmacist || !pharmacist.pharmacy_id) {
      throw new ForbiddenException(
        'Pharmacist is not assigned to any pharmacy',
      );
    }

    return pharmacist;
  }
}
