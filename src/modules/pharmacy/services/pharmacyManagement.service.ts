import {
  NotFoundException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { CreatePharmacyDto } from '../dto/create-pharmacy.dto';
import { UpdatePharmacyDto } from '../dto/update-pharmacy.dto';

@Injectable()
export class PharmacyManagementService {
  constructor(
    @InjectRepository(Pharmacy)
    private readonly pharmacyRepo: Repository<Pharmacy>,
  ) {}

  async getPharmacyOrFail(pharmacy_id: string) {
    const pharmacy = await this.pharmacyRepo.findOne({
      where: { pharmacy_id },
    });

    if (!pharmacy) {
      throw new NotFoundException('Pharmacy not found');
    }

    return pharmacy;
  }

  async createPharmacy(owner_id: string, dto: CreatePharmacyDto) {
    const licenseExists = await this.pharmacyRepo.exist({
      where: { license_number: dto.license_number },
    });

    if (licenseExists) {
      throw new ConflictException('license_number already exists');
    }

    const existingOwnerPharmacy = await this.pharmacyRepo.exist({
      where: { owner_id },
    });

    if (existingOwnerPharmacy) {
      throw new ConflictException('Pharmacist already owns a pharmacy');
    }

    const entity = this.pharmacyRepo.create({
      ...dto,
      owner: { user_id: owner_id },
    });

    return this.pharmacyRepo.save(entity);
  }

  async updatePharmacy(pharmacy_id: string, dto: UpdatePharmacyDto) {
    const pharmacy = await this.getPharmacyOrFail(pharmacy_id);

    if (dto.license_number && dto.license_number !== pharmacy.license_number) {
      const exists = await this.pharmacyRepo.exist({
        where: { license_number: dto.license_number },
      });

      if (exists) {
        throw new ConflictException('license_number already exists');
      }
    }

    Object.assign(pharmacy, dto);

    return this.pharmacyRepo.save(pharmacy);
  }

  async listPharmacies(
    search?: string,
    is_active?: boolean,
    page = 1,
    limit = 20,
  ) {
    page = Math.max(1, page);
    limit = Math.min(100, Math.max(1, limit));

    const qb = this.pharmacyRepo.createQueryBuilder('p');

    if (typeof is_active === 'boolean') {
      qb.andWhere('p.is_active = :is_active', { is_active });
    }

    if (search) {
      qb.andWhere('(p.name ILIKE :search OR p.license_number ILIKE :search)', {
        search: `%${search}%`,
      });
    }

    qb.orderBy('p.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();

    return { data, total, page, limit };
  }
}
