import { Repository, DataSource, In } from 'typeorm';
import { PrescriptionManagementService } from './prescriptionManagement.service';
import { PharmacistContextService } from './pharmacistContext.service';
import { PrescriptionStateMachineService } from './prescriptionStateMachine.service';
import { Prescription } from '../../../entities/prescription/prescription.entity';
import { PrescriptionItem } from '../../../entities/prescription/prescription-item.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('PrescriptionManagementService (PRE-002, PRE-003, PRE-004, PRE-005)', () => {
  const build = () => {
    const prescriptionRepo = {
      findOne: jest.fn(),
      create: jest.fn((v: any) => v),
      save: jest.fn(async (v: any) => v),
    } as any;
    const itemRepo = {
      create: jest.fn((v: any) => v),
      save: jest.fn(async (v: any) => v),
    } as any;
    const medicationRepo = { find: jest.fn() } as any;
    const pharmacistRepo = {} as any;
    const dataSource = {
      transaction: jest.fn(async (cb: any) =>
        cb({
          // The service resolves its transaction repositories with the
          // standard one-arg repository style
          // (`manager.getRepository(Entity).create(value)/.save(value)`), so
          // the manager must hand back the SAME mocks the assertions inspect
          // (the old mock built a detached two-arg repo per call, so nothing
          // the service wrote was ever observable and `save()` returned
          // undefined).
          getRepository: (entity: any) =>
            entity === PrescriptionItem
              ? itemRepo
              : entity === Medication
                ? medicationRepo
                : prescriptionRepo,
        }),
      ),
    } as any;
    const pharmacistContext = {
      getPharmacistByUserId: jest.fn(),
      getPharmacistWithPharmacy: jest.fn(),
    } as any;
    // Phase-2 dependencies: the in-transaction audit writer and the
    // connection gate (defaults = connected patient, empty ref map — the
    // gate's rejection paths get their own tests below).
    const audit = { log: jest.fn(async () => undefined) } as any;
    const connectionQuery = {
      assertConnectedPatient: jest.fn(async () => ({
        patient_user_id: 'u-p1',
        patient_ref: 'ref00001',
      })),
      getPatientRefs: jest.fn(async () => new Map<string, string>()),
    } as any;
    const stateMachine = new PrescriptionStateMachineService();
    const service = new PrescriptionManagementService(
      dataSource,
      pharmacistContext,
      stateMachine,
      prescriptionRepo,
      itemRepo,
      medicationRepo,
      pharmacistRepo,
      audit,
      connectionQuery,
    );
    return {
      service,
      prescriptionRepo,
      medicationRepo,
      pharmacistContext,
      audit,
      connectionQuery,
    };
  };

  describe('createPrescription (PRE-002, PRE-003, PRE-005)', () => {
    it('rejects when no items are provided', async () => {
      const { service, pharmacistContext } = build();
      await expect(
        service.createPrescription('u1', {
          patient_id: 'p1',
          prescription_date: '2026-08-24',
          items: [],
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(
        pharmacistContext.getPharmacistWithPharmacy,
      ).not.toHaveBeenCalled();
    });

    it('rejects when prescription_date is missing', async () => {
      const { service } = build();
      await expect(
        service.createPrescription('u1', {
          patient_id: 'p1',
          items: [{ medication_id: 'm1', quantity: 5, dosage: '1 tab' }],
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects when quantity is not a positive integer', async () => {
      const { service, pharmacistContext } = build();
      pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
        pharmacist: { pharmacist_id: 'ph-1' },
        pharmacyId: 'pc-1',
      });
      await expect(
        service.createPrescription('u1', {
          patient_id: 'p1',
          prescription_date: '2026-08-24',
          items: [{ medication_id: 'm1', quantity: 0, dosage: '1 tab' }],
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('uses canonical pharmacist_id (PRE-002) and required fields (PRE-003)', async () => {
      const { service, prescriptionRepo, medicationRepo, pharmacistContext } =
        build();
      pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
        pharmacist: { pharmacist_id: 'ph-canonical' },
        pharmacyId: 'pc-1',
      });
      medicationRepo.find.mockResolvedValue([{ medication_id: 'm1' }]);
      let captured: any = null;
      prescriptionRepo.create.mockImplementation((v: any) => {
        captured = v;
        return v;
      });
      prescriptionRepo.save.mockImplementation(async (v: any) => ({
        ...v,
        prescription_id: 'r-1',
      }));

      await service.createPrescription('u1', {
        patient_id: 'p1',
        prescription_date: '2026-08-24',
        items: [
          {
            medication_id: 'm1',
            quantity: 30,
            dosage: '1 tab',
            instructions: 'with food',
          },
        ],
      });

      expect(captured.pharmacist_id).toBe('ph-canonical');
      expect(captured.pharmacy_id).toBe('pc-1');
      expect(captured.prescription_date).toBe('2026-08-24');
      expect(captured.patient_id).toBe('p1');
      expect(captured.status).toBe('PENDING');
    });

    it('is idempotent via idempotency_key (PRE-005)', async () => {
      const {
        service,
        prescriptionRepo,
        medicationRepo,
        pharmacistContext,
        connectionQuery,
      } = build();
      pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
        pharmacist: { pharmacist_id: 'ph-1' },
        pharmacyId: 'pc-1',
      });
      medicationRepo.find.mockResolvedValue([{ medication_id: 'm1' }]);
      const existing = { prescription_id: 'r-existing' };
      prescriptionRepo.findOne.mockResolvedValue(existing);

      const result = await service.createPrescription('u1', {
        patient_id: 'p1',
        prescription_date: '2026-08-24',
        idempotency_key: 'idem-1',
        items: [{ medication_id: 'm1', quantity: 5, dosage: '1 tab' }],
      });
      // The replay returns the EXISTING prescription (projected to the
      // pharmacy-facing safe row) — never a second creation.
      expect(result?.prescription_id).toBe('r-existing');
      expect(connectionQuery.assertConnectedPatient).toHaveBeenCalledWith(
        'pc-1',
        'p1',
      );
    });

    it('Phase-2 gate: a patient without an ACTIVE pharmacy connection is rejected (404) before anything is written', async () => {
      const {
        service,
        prescriptionRepo,
        pharmacistContext,
        connectionQuery,
        audit,
      } = build();
      pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
        pharmacist: { pharmacist_id: 'ph-1' },
        pharmacyId: 'pc-1',
      });
      connectionQuery.assertConnectedPatient.mockRejectedValue(
        new NotFoundException({
          message: 'Patient not found',
          error_code: 'PATIENT_NOT_CONNECTABLE',
        }),
      );

      await expect(
        service.createPrescription('u1', {
          patient_id: 'p-other-org',
          prescription_date: '2026-08-24',
          items: [{ medication_id: 'm1', quantity: 5, dosage: '1 tab' }],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);

      // Fail closed: no save, no transaction, no audit row.
      expect(prescriptionRepo.save).not.toHaveBeenCalled();
      expect(prescriptionRepo.create).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('Phase-2 gate: the connection check also guards the idempotent replay (a revoked connection cannot reuse a key)', async () => {
      const { service, prescriptionRepo, pharmacistContext, connectionQuery } =
        build();
      pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
        pharmacist: { pharmacist_id: 'ph-1' },
        pharmacyId: 'pc-1',
      });
      connectionQuery.assertConnectedPatient.mockRejectedValue(
        new NotFoundException('Patient not found'),
      );

      await expect(
        service.createPrescription('u1', {
          patient_id: 'p1',
          prescription_date: '2026-08-24',
          idempotency_key: 'idem-1',
          items: [{ medication_id: 'm1', quantity: 5, dosage: '1 tab' }],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prescriptionRepo.findOne).not.toHaveBeenCalled();
    });

    it('Phase-2 audit: a successful create writes pharmacy.prescription.create IN the transaction, with counts/refs only (no PII)', async () => {
      const {
        service,
        prescriptionRepo,
        medicationRepo,
        pharmacistContext,
        audit,
      } = build();
      pharmacistContext.getPharmacistWithPharmacy.mockResolvedValue({
        pharmacist: { pharmacist_id: 'ph-1' },
        pharmacyId: 'pc-1',
      });
      medicationRepo.find.mockResolvedValue([
        { medication_id: 'm1' },
        { medication_id: 'm2' },
      ]);
      prescriptionRepo.save.mockImplementation(async (v: any) => ({
        ...v,
        prescription_id: 'r-1',
      }));
      prescriptionRepo.findOne.mockResolvedValue(null);

      await service.createPrescription('u1', {
        patient_id: 'p1',
        prescription_date: '2026-08-24',
        items: [
          { medication_id: 'm1', quantity: 5, dosage: '1 tab' },
          { medication_id: 'm2', quantity: 2, dosage: '2 tab' },
        ],
      });

      expect(audit.log).toHaveBeenCalledTimes(1);
      const call = audit.log.mock.calls[0][0];
      expect(call.action).toBe('pharmacy.prescription.create');
      expect(call.entityType).toBe('prescription');
      expect(call.entityId).toBe('r-1');
      expect(call.userId).toBe('u1');
      expect(call.entityManager).toBeDefined(); // same transaction (OPS-042)
      expect(call.payload).toEqual({
        pharmacy_id: 'pc-1',
        patient_ref: 'ref00001',
        item_count: 2,
        status: 'PENDING',
      });
    });
  });

  describe('searchPharmacistPrescriptions (Phase-2 contract)', () => {
    it('returns a BARE ARRAY of safe rows with patient_ref — no envelope, no total, no idempotency_key', async () => {
      const { service, prescriptionRepo, pharmacistContext, connectionQuery } =
        build();
      pharmacistContext.getPharmacistByUserId.mockResolvedValue({
        pharmacist_id: 'ph-1',
      });
      const entity: any = Object.assign(new Prescription(), {
        prescription_id: 'r-1',
        patient_id: 'p-1',
        pharmacist_id: 'ph-1',
        pharmacy_id: 'pc-1',
        prescription_date: new Date('2026-08-24'),
        status: 'PENDING',
        notes: null,
        doctor_name: 'Dr',
        doctor_license: null,
        idempotency_key: 'secret-key',
        created_at: new Date('2026-08-24'),
        updated_at: new Date('2026-08-24'),
        items: [],
      });
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => [entity]),
      };
      prescriptionRepo.createQueryBuilder = jest.fn(() => qb);
      connectionQuery.getPatientRefs.mockResolvedValue(
        new Map([['p-1', 'abcd1234']]),
      );

      const result = await service.searchPharmacistPrescriptions('u1', {});

      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(1);
      expect(result[0].patient_ref).toBe('abcd1234');
      expect(result[0].prescription_id).toBe('r-1');
      expect(result[0]).not.toHaveProperty('idempotency_key');
      expect(result[0]).not.toHaveProperty('pagination');
    });
  });

  describe('transition (PRE-004)', () => {
    it('rejects illegal transition', async () => {
      const { service, prescriptionRepo, pharmacistContext } = build();
      pharmacistContext.getPharmacistByUserId.mockResolvedValue({
        pharmacist_id: 'ph-1',
      });
      prescriptionRepo.findOne.mockResolvedValue({
        prescription_id: 'r-1',
        status: 'REJECTED',
        pharmacist_id: 'ph-1',
      });
      await expect(
        service.transition('u1', 'r-1', 'ACCEPTED'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('returns NotFound for missing prescription', async () => {
      const { service, prescriptionRepo, pharmacistContext } = build();
      pharmacistContext.getPharmacistByUserId.mockResolvedValue({
        pharmacist_id: 'ph-1',
      });
      prescriptionRepo.findOne.mockResolvedValue(null);
      await expect(
        service.transition('u1', 'r-1', 'ACCEPTED'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
