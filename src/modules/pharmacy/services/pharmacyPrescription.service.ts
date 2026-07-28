import {
  BadRequestException,
  NotFoundException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';

import {
  Prescription,
  PrescriptionStatus,
} from '../../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../../entities/prescription/prescription-item.entity';
import { Medication } from '../../../entities/medication/medication.entity';

import { CreatePrescriptionWithItemsDto } from '../dto/create-prescription-with-items.dto';
import { PharmacyManagementService } from './pharmacyManagement.service';

@Injectable()
export class PharmacyPrescriptionService {
  constructor(
    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,

    @InjectRepository(PrescriptionItem)
    private readonly itemRepo: Repository<PrescriptionItem>,

    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,

    @InjectDataSource()
    private readonly dataSource: DataSource,

    private readonly pharmacyService: PharmacyManagementService,
  ) {}

  async createPrescriptionWithItems(dto: CreatePrescriptionWithItemsDto) {
    const pharmacy = await this.pharmacyService.getPharmacyOrFail(
      dto.pharmacy_id,
    );

    if (!dto.items?.length) {
      throw new BadRequestException('items are required');
    }

    const medIds = dto.items.map((item) => item.medication_id);

    if (new Set(medIds).size !== medIds.length) {
      throw new BadRequestException('Duplicate medications in prescription');
    }

    const meds = await this.medicationRepo.findBy({
      medication_id: In(medIds),
    });

    if (meds.length !== medIds.length) {
      throw new NotFoundException('Some medications not found');
    }

    return this.dataSource.transaction(async (manager) => {
      const prescription: Prescription = manager
        .getRepository(Prescription)
        .create({
          pharmacy_id: pharmacy.pharmacy_id,
          patient_id: dto.patient_id,
          doctor_name: dto.doctor_name,
          doctor_license: dto.doctor_license,
          prescription_date: dto.prescription_date,
          notes: dto.notes,
          status:
            (dto.status?.toUpperCase() as PrescriptionStatus) ?? 'PENDING',
        });

      const savedPrescription = await manager.save(prescription);

      const items = dto.items.map((item) =>
        manager.getRepository(PrescriptionItem).create({
          prescription_id: savedPrescription.prescription_id,
          medication_id: item.medication_id,
          custom_name: item.custom_name,
          quantity: item.quantity,
          dosage: item.dosage,
          duration: item.duration,
          instructions: item.instructions,
          filled_quantity: 0,
          is_filled: false,
        }),
      );

      await manager.insert(PrescriptionItem, items);

      return savedPrescription;
    });
  }

  async getPrescriptionById(prescription_id: string) {
    const prescription = await this.prescriptionRepo.findOne({
      where: { prescription_id },
      relations: ['items'],
    });

    if (!prescription) {
      throw new NotFoundException('Prescription not found');
    }

    return prescription;
  }
}
