import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';

import { ListMedicationsQueryDto } from '../dto/list-medications-query.dto';
import { CreateMedicationDto } from '../dto/create-medication.dto';
import { UpdateMedicationDto } from '../dto/update-medication.dto';

@Injectable()
export class MedicationCatalogService {
  constructor(
    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,

    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
  ) {}

  async getMedicationOrFail(id: string) {
    const med = await this.medicationRepo.findOne({
      where: { medication_id: id },
    });

    if (!med) {
      throw new NotFoundException('Medication not found');
    }

    return med;
  }

  async listMedications(query: ListMedicationsQueryDto) {
    const {
      q,
      brand,
      dosageForm,
      limit = 20,
      offset = 0,
      orderBy = 'name',
      orderDir = 'ASC',
    } = query;

    const allowedOrderFields = [
      'name',
      'brand_name',
      'dosage_form',
      'strength',
      'created_at',
      'updated_at',
    ];

    const safeOrderBy = allowedOrderFields.includes(orderBy) ? orderBy : 'name';

    const safeOrderDir = orderDir === 'DESC' ? 'DESC' : 'ASC';

    const qb = this.medicationRepo.createQueryBuilder('m');

    if (q) {
      qb.andWhere(
        `(m.name ILIKE :q OR m.generic_name ILIKE :q OR m.brand_name ILIKE :q OR m.manufacturer ILIKE :q)`,
        { q: `%${q}%` },
      );
    }

    if (brand) {
      qb.andWhere('m.brand_name ILIKE :brand', { brand: `%${brand}%` });
    }

    if (dosageForm) {
      qb.andWhere('m.dosage_form = :dosageForm', { dosageForm });
    }

    qb.orderBy(`m.${safeOrderBy}`, safeOrderDir).skip(offset).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return { items, total, limit, offset };
  }

  async createMedication(dto: CreateMedicationDto) {
    await this.ensureMedicationIsNotDuplicate(dto);

    const entity = this.medicationRepo.create({
      ...dto,
      warnings: dto.warnings ?? [],
    });

    return this.medicationRepo.save(entity);
  }

  async getMedicationById(id: string) {
    return this.getMedicationOrFail(id);
  }

  async updateMedication(id: string, dto: UpdateMedicationDto) {
    const med = await this.getMedicationOrFail(id);

    await this.ensureMedicationIsNotDuplicate(
      {
        name: dto.name ?? med.name,
        brand_name: dto.brand_name ?? med.brand_name ?? undefined,
        dosage_form: dto.dosage_form ?? med.dosage_form ?? undefined,
        strength: dto.strength ?? med.strength ?? undefined,
      },
      id,
    );

    Object.assign(med, dto);

    return this.medicationRepo.save(med);
  }

  async deleteMedication(id: string) {
    await this.getMedicationOrFail(id);

    const used = await this.patientMedicationRepo.exist({
      where: { medication_id: id },
    });

    if (used) {
      throw new BadRequestException(
        'Medication is used by patients and cannot be deleted',
      );
    }

    await this.medicationRepo.delete({ medication_id: id });

    return { deleted: true };
  }

  private async ensureMedicationIsNotDuplicate(
    dto: Pick<
      CreateMedicationDto,
      'name' | 'brand_name' | 'dosage_form' | 'strength'
    >,
    excludeMedicationId?: string,
  ) {
    const qb = this.medicationRepo
      .createQueryBuilder('m')
      .where('LOWER(m.name) = LOWER(:name)', { name: dto.name })
      .andWhere(
        `COALESCE(LOWER(m.brand_name), '') = COALESCE(LOWER(:brandName), '')`,
        { brandName: dto.brand_name ?? '' },
      )
      .andWhere(
        `COALESCE(LOWER(m.dosage_form), '') = COALESCE(LOWER(:dosageForm), '')`,
        { dosageForm: dto.dosage_form ?? '' },
      )
      .andWhere(
        `COALESCE(LOWER(m.strength), '') = COALESCE(LOWER(:strength), '')`,
        { strength: dto.strength ?? '' },
      );

    if (excludeMedicationId) {
      qb.andWhere('m.medication_id != :excludeMedicationId', {
        excludeMedicationId,
      });
    }

    const exists = await qb.getExists();

    if (exists) {
      throw new ConflictException(
        'Medication with same name, brand, dosage form and strength already exists',
      );
    }
  }
}
