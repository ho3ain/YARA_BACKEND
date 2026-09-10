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
    const stateMachine = new PrescriptionStateMachineService();
    const service = new PrescriptionManagementService(
      dataSource,
      pharmacistContext,
      stateMachine,
      prescriptionRepo,
      itemRepo,
      medicationRepo,
      pharmacistRepo,
    );
    return { service, prescriptionRepo, medicationRepo, pharmacistContext };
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
      expect(pharmacistContext.getPharmacistWithPharmacy).not.toHaveBeenCalled();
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
          items: [
            { medication_id: 'm1', quantity: 0, dosage: '1 tab' },
          ],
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
      medicationRepo.find.mockResolvedValue([
        { medication_id: 'm1' },
      ]);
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
      } as any);

      expect(captured.pharmacist_id).toBe('ph-canonical');
      expect(captured.pharmacy_id).toBe('pc-1');
      expect(captured.prescription_date).toBe('2026-08-24');
      expect(captured.patient_id).toBe('p1');
      expect(captured.status).toBe('PENDING');
    });

    it('is idempotent via idempotency_key (PRE-005)', async () => {
      const { service, prescriptionRepo, medicationRepo, pharmacistContext } =
        build();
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
        items: [
          { medication_id: 'm1', quantity: 5, dosage: '1 tab' },
        ],
      } as any);
      expect(result).toEqual(existing);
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
      await expect(service.transition('u1', 'r-1', 'ACCEPTED')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
