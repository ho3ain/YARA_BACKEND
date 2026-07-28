import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { UpdatePharmacistProfileDto } from '../dto/update-pharmacist-profile.dto';

@Injectable()
export class PharmacistProfileService {
  constructor(
    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,
  ) {}

  async getPharmacistMe(user_id: string) {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id },
    });
    if (!pharmacist)
      throw new NotFoundException('Pharmacist profile not found');
    return pharmacist;
  }

  async updatePharmacistMe(user_id: string, dto: UpdatePharmacistProfileDto) {
    const pharmacist = await this.getPharmacistMe(user_id);
    await this.pharmacistRepo.update(
      { pharmacist_id: pharmacist.pharmacist_id },
      dto,
    );
    return this.pharmacistRepo.findOne({
      where: { pharmacist_id: pharmacist.pharmacist_id },
    });
  }
}
