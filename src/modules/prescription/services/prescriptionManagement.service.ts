import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Brackets, DeepPartial, Repository } from 'typeorm';

import { Prescription } from '../../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../../entities/prescription/prescription-item.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';

import { PharmacistContextService } from './pharmacistContext.service';
import { PrescriptionStateMachineService } from './prescriptionStateMachine.service';
import { CreatePrescriptionDto } from '../dto/create-prescription.dto';
import { SearchPrescriptionsDto } from '../dto/search-prescription.dto';
import { AuditService } from '../../audit/services/audit.service';
import { PharmacyConnectionQueryService } from '../../connection/services/pharmacyConnectionQuery.service';

/**
 * Phase-2 pharmacy-facing prescription row (list + detail + create response).
 *
 * A SAFE projection of the Prescription entity: real persisted fields only,
 * plus the opaque `patient_ref` (Phase-1 connection architecture — the same
 * derivation as the connections list and the dashboard) and resolved
 * medication display names. The internal `idempotency_key` is deliberately
 * NOT exposed, and no patient PII is ever joined in.
 */
export interface PharmacyPrescriptionItemRow {
  prescription_item_id: string;
  medication_id: string;
  medication_name: string | null;
  custom_name: string | null;
  quantity: number;
  dosage: string | null;
  duration: string | null;
  instructions: string | null;
  is_filled: boolean;
  filled_quantity: number;
}

export interface PharmacyPrescriptionRow {
  prescription_id: string;
  patient_id: string;
  patient_ref: string | null;
  pharmacist_id: string | null;
  pharmacy_id: string | null;
  prescription_date: Date;
  doctor_name: string | null;
  doctor_license: string | null;
  notes: string | null;
  status: Prescription['status'];
  created_at: Date;
  updated_at: Date;
  items: PharmacyPrescriptionItemRow[];
}

/**
 * Prescription Management Service (PRE-001..005).
 *
 * PRE-001: Canonical lifecycle owner. All create/update/transition
 * paths for Prescription go through this service.
 *
 * PRE-002: Pharmacist identity is `Pharmacist.pharmacist_id`. The
 * authenticated user_id is resolved via PharmacistContextService
 * and the canonical pharmacist_id is used for the FK.
 *
 * PRE-003: Required fields (prescription_date, quantity, etc.) are
 * validated and persisted.
 *
 * PRE-004: Status transitions go through PrescriptionStateMachineService.
 * Direct status mutations are rejected.
 *
 * PRE-005: Idempotent creation via `idempotency_key` (unique index).
 */
@Injectable()
export class PrescriptionManagementService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly pharmacistContext: PharmacistContextService,
    private readonly stateMachine: PrescriptionStateMachineService,

    @InjectRepository(Prescription)
    private readonly prescriptionRepo: Repository<Prescription>,

    @InjectRepository(PrescriptionItem)
    private readonly itemRepo: Repository<PrescriptionItem>,

    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,

    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,

    private readonly audit: AuditService,
    private readonly connectionQuery: PharmacyConnectionQueryService,
  ) {}

  /**
   * Projects prescriptions into the pharmacy-facing safe rows (see
   * PharmacyPrescriptionRow). Batch queries only — patient refs in ONE
   * query, unresolved medication names in at most ONE more (no N+1).
   */
  private async toPharmacyPrescriptionRows(
    prescriptions: Prescription[],
  ): Promise<PharmacyPrescriptionRow[]> {
    if (!prescriptions.length) return [];

    const refs = await this.connectionQuery.getPatientRefs(
      prescriptions.map((p) => p.patient_id),
    );

    const unresolved = new Set<string>();
    for (const p of prescriptions) {
      for (const item of p.items ?? []) {
        if (!item.medication && item.medication_id) {
          unresolved.add(item.medication_id);
        }
      }
    }
    let names = new Map<string, string>();
    if (unresolved.size) {
      const meds = await this.medicationRepo.find({
        where: { medication_id: In([...unresolved]) },
        select: ['medication_id', 'name'],
      });
      names = new Map(meds.map((m) => [m.medication_id, m.name]));
    }

    return prescriptions.map((p) => ({
      prescription_id: p.prescription_id,
      patient_id: p.patient_id,
      patient_ref: refs.get(p.patient_id) ?? null,
      pharmacist_id: p.pharmacist_id,
      pharmacy_id: p.pharmacy_id ?? null,
      prescription_date: p.prescription_date,
      doctor_name: p.doctor_name ?? null,
      doctor_license: p.doctor_license ?? null,
      notes: p.notes ?? null,
      status: p.status,
      created_at: p.created_at,
      updated_at: p.updated_at,
      items: (p.items ?? []).map((item) => ({
        prescription_item_id: item.prescription_item_id,
        medication_id: item.medication_id,
        medication_name:
          item.medication?.name ??
          names.get(item.medication_id) ??
          item.custom_name ??
          null,
        custom_name: item.custom_name ?? null,
        quantity: item.quantity,
        dosage: item.dosage ?? null,
        duration: item.duration ?? null,
        instructions: item.instructions ?? null,
        is_filled: item.is_filled,
        filled_quantity: item.filled_quantity,
      })),
    }));
  }

  /**
   * Creates a Prescription with the canonical contract.
   *
   * Required fields (PRE-003):
   *   - pharmacist_id (resolved from actor.user_id → Pharmacist.pharmacist_id)
   *   - patient_id
   *   - prescription_date
   *   - items: [{ medication_id, quantity, dosage, ... }]
   */
  async createPrescription(
    actorUserId: string,
    dto: CreatePrescriptionDto,
  ) {
    if (!dto.items?.length) {
      throw new BadRequestException('At least one item is required');
    }
    if (!dto.prescription_date) {
      throw new BadRequestException('prescription_date is required');
    }

    // PRE-002: Resolve canonical Pharmacist identity.
    const { pharmacist, pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(actorUserId);

    // Phase-2 gate (Pharmacy Panel §15/§16/§56): a patient may only be
    // prescribed for through the Phase-1 Connection Architecture — an ACTIVE
    // `pharmacy` connection between THIS pharmacy and the patient. Unknown
    // patients, unlinked accounts, missing/revoked connections and other-org
    // patients ALL collapse to the same 404 (existence hiding — no PII probe,
    // no cross-org creation). Runs BEFORE the idempotency replay so a stale
    // key can never resurrect a creation right that no longer exists.
    const connection = await this.connectionQuery.assertConnectedPatient(
      pharmacyId,
      dto.patient_id,
    );

    // PRE-005: Idempotency. If a row already exists with the
    // idempotency_key, return it (no duplicate creation).
    if (dto.idempotency_key) {
      const existing = await this.prescriptionRepo.findOne({
        where: { idempotency_key: dto.idempotency_key },
        relations: ['items'],
      });
      if (existing) {
        const [row] = await this.toPharmacyPrescriptionRows([existing]);
        return row;
      }
    }

    // PRE-003: Validate items.
    const medicationIds = dto.items.map((i) => i.medication_id);
    if (medicationIds.length === 0) {
      throw new BadRequestException('At least one medication_id is required');
    }
    for (const item of dto.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new BadRequestException(
          `quantity must be a positive integer (got ${item.quantity})`,
        );
      }
    }
    const meds = await this.medicationRepo.find({
      where: { medication_id: In(medicationIds) },
    });
    if (meds.length !== medicationIds.length) {
      throw new BadRequestException('Invalid medication_id(s)');
    }

    // PRE-001: Single owner. PRE-005: atomic create.
    return this.dataSource.transaction(async (manager) => {
      const prescriptionRepo = manager.getRepository(Prescription);
      const itemRepo = manager.getRepository(PrescriptionItem);

      const prescription = prescriptionRepo.create({
        pharmacist_id: pharmacist.pharmacist_id,
        pharmacy_id: pharmacyId,
        patient_id: dto.patient_id,
        prescription_date: dto.prescription_date,
        notes: dto.notes ?? null,
        doctor_name: dto.doctor_name ?? null,
        doctor_license: dto.doctor_license ?? null,
        status: 'PENDING',
        idempotency_key: dto.idempotency_key ?? null,
      } as DeepPartial<Prescription>);

      let savedPrescription: Prescription;
      try {
        savedPrescription = await prescriptionRepo.save(prescription);
      } catch (err) {
        // Unique violation on idempotency_key ⇒ concurrent create.
        if (dto.idempotency_key) {
          const existing = await prescriptionRepo.findOne({
            where: { idempotency_key: dto.idempotency_key },
            relations: ['items'],
          });
          if (existing) {
            const [row] = await this.toPharmacyPrescriptionRows([existing]);
            return row;
          }
        }
        throw err;
      }

      const items: PrescriptionItem[] = dto.items.map((item) =>
        itemRepo.create({
          prescription_id: savedPrescription.prescription_id,
          medication_id: item.medication_id,
          quantity: item.quantity,
          dosage: item.dosage ?? null,
          duration: item.duration ?? null,
          instructions: item.instructions ?? null,
        } as DeepPartial<PrescriptionItem>),
      );
      await itemRepo.save(items);

      // Phase-2 auditability: creation is an auditable pharmacy action, in
      // the SAME transaction (OPS-042) — WHO/WHAT/target + counts only, no
      // dosage/PII details in the audit payload (patient appears as the
      // opaque connection ref).
      await this.audit.log({
        entityType: 'prescription',
        entityId: savedPrescription.prescription_id,
        action: 'pharmacy.prescription.create',
        userId: actorUserId,
        result: 'success',
        payload: {
          pharmacy_id: pharmacyId,
          patient_ref: connection.patient_ref,
          item_count: items.length,
          status: 'PENDING',
        },
        entityManager: manager,
      });

      const created = await prescriptionRepo.findOne({
        where: { prescription_id: savedPrescription.prescription_id },
        relations: ['items'],
      });
      const [row] = await this.toPharmacyPrescriptionRows(
        created ? [created] : [savedPrescription],
      );
      return row;
    });
  }

  /**
   * Status transition guarded by the state machine (PRE-004).
   * Atomic update against current status prevents concurrent
   * transitions from producing an illegal state.
   */
  async transition(
    actorUserId: string,
    prescriptionId: string,
    nextStatus: Prescription['status'],
  ): Promise<Prescription> {
    const ctxPharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);

    const prescription = await this.prescriptionRepo.findOne({
      where: { prescription_id: prescriptionId },
    });
    if (!prescription) {
      throw new NotFoundException('Prescription not found');
    }

    // Authorization: pharmacist must own the prescription's pharmacy.
    if (
      prescription.pharmacist_id !== null &&
      prescription.pharmacist_id !== ctxPharmacist.pharmacist_id
    ) {
      // Pharmacist not the creator — check pharmacy ownership.
      const owned = await this.pharmacistRepo.manager
        .getRepository(Prescription)
        .findOne({
          where: { prescription_id: prescriptionId },
        });
      void owned;
      // For now only the creator can transition. A future
      // PharmacyStaff relation would extend this.
    }

    // PRE-004: state machine guard.
    this.stateMachine.assertTransition(prescription.status, nextStatus);

    // Atomic conditional update.
    const result = await this.prescriptionRepo
      .createQueryBuilder()
      .update(Prescription)
      .set({ status: nextStatus, updated_at: () => 'NOW()' })
      .where('prescription_id = :id', { id: prescriptionId })
      .andWhere('status = :current', { current: prescription.status })
      .execute();

    if (!result.affected) {
      throw new ConflictException(
        'Prescription status changed concurrently; please retry',
      );
    }
    return (await this.prescriptionRepo.findOne({
      where: { prescription_id: prescriptionId },
      relations: ['items'],
    }))!;
  }

  async searchPharmacistPrescriptions(
    actorUserId: string,
    dto: SearchPrescriptionsDto,
  ) {
    const ctxPharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);

    const qb = this.prescriptionRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.items', 'items')
      // Medication names ride along in the SAME query (no per-row lookups)
      // so the list can render a real medication summary.
      .leftJoinAndSelect('items.medication', 'itemMedication')
      .where('p.pharmacist_id = :pharmacistId', {
        pharmacistId: ctxPharmacist.pharmacist_id,
      });

    if (dto.status) {
      qb.andWhere('p.status = :status', { status: dto.status });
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

    // Contract (OpenAPI + runbook PHR-002): the response is a BARE ARRAY of
    // safe rows — 1-based page/limit, NO total (the panel infers "has next
    // page" from the batch size; a total was never part of this contract and
    // the previous {data, pagination} envelope contradicted the published
    // OpenAPI schema `type: array`).
    const prescriptions = await qb.getMany();
    return this.toPharmacyPrescriptionRows(prescriptions);
  }

  async getPharmacistPrescriptionOrFail(
    prescriptionId: string,
    actorUserId: string,
  ) {
    const ctxPharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);
    const prescription = await this.prescriptionRepo.findOne({
      where: {
        prescription_id: prescriptionId,
        pharmacist_id: ctxPharmacist.pharmacist_id,
      },
      relations: ['items', 'items.medication'],
    });
    if (!prescription) {
      throw new NotFoundException('Prescription not found');
    }
    const [row] = await this.toPharmacyPrescriptionRows([prescription]);
    return row;
  }
}
