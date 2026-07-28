import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository, Brackets, DeepPartial } from 'typeorm';

import { Prescription } from '../../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../../entities/prescription/prescription-item.entity';
import { Medication } from '../../../entities/medication/medication.entity';

import { PharmacistContextService } from './pharmacistContext.service';
import { CreatePrescriptionDto } from '../dto/create-prescription.dto';
import { SearchPrescriptionsDto } from '../dto/search-prescription.dto';

@Injectable()
export class PrescriptionManagementService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly pharmacistContext: PharmacistContextService,

    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,

    @InjectRepository(PrescriptionItem)
    private readonly itemRepo: Repository<PrescriptionItem>,

    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,
  ) {}

  async createPrescription(
    pharmacistUserId: string,
    dto: CreatePrescriptionDto,
  ) {
    const pharmacist =
      await this.pharmacistContext.getPharmacist(pharmacistUserId);

    const medicationIds = dto.items.map((i) => i.medication_id);

    const meds = await this.medicationRepo.find({
      where: { medication_id: In(medicationIds) },
    });

    if (meds.length !== medicationIds.length) {
      throw new BadRequestException('Invalid medication_id');
    }

    return this.dataSource.transaction(async (manager) => {
      const prescriptionRepo = manager.getRepository(Prescription);
      const itemRepo = manager.getRepository(PrescriptionItem);

      if (!pharmacist.pharmacy_id) {
        throw new BadRequestException('Pharmacist has no pharmacy assigned');
      }
      const prescription = prescriptionRepo.create({
        pharmacist_id: pharmacistUserId,
        pharmacy_id: pharmacist.pharmacy_id,
        patient_id: dto.patient_id,
        notes: dto.note ?? undefined,
        status: 'PENDING',
      });

      const savedPrescription = await prescriptionRepo.save(prescription);

      const items: PrescriptionItem[] = dto.items.map((item) => {
        const entity: DeepPartial<PrescriptionItem> = {
          prescription_id: savedPrescription.prescription_id,
          medication_id: item.medication_id,
          dosage: item.dosage,
          instructions: item.instructions ?? undefined,
        };

        return itemRepo.create(entity);
      });

      await itemRepo.save(items);

      return prescriptionRepo.findOne({
        where: { prescription_id: savedPrescription.prescription_id },
        relations: ['items'],
      });
    });
  }

  async searchPharmacistPrescriptions(
    pharmacistUserId: string,
    dto: SearchPrescriptionsDto,
  ) {
    const qb = this.prescriptionRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.items', 'items')
      .where('p.pharmacist_id = :pharmacistUserId', {
        pharmacistUserId,
      });

    if (dto.status) {
      qb.andWhere('p.status = :status', {
        status: dto.status,
      });
    }

    if (dto.patientId) {
      qb.andWhere('p.patient_id = :patientId', {
        patientId: dto.patientId,
      });
    }

    if (dto.search) {
      qb.andWhere(
        new Brackets((sub) => {
          sub
            .where('CAST(p.prescription_id AS TEXT) ILIKE :search', {
              search: `%${dto.search}%`,
            })
            .orWhere('p.notes ILIKE :search', {
              search: `%${dto.search}%`,
            });
        }),
      );
    }

    const page = dto.page ?? 1;
    const limit = Math.min(dto.limit ?? 20, 100);

    qb.orderBy('p.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getPharmacistPrescriptionOrFail(
    prescriptionId: string,
    pharmacistUserId: string,
  ) {
    const prescription = await this.prescriptionRepo.findOne({
      where: {
        prescription_id: prescriptionId,
        pharmacist_id: pharmacistUserId,
      },
      relations: ['items'],
    });

    if (!prescription) {
      throw new BadRequestException('Prescription not found');
    }

    return prescription;
  }
}
