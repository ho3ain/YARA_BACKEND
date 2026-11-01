import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../auth/enums/user-role.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { MeasurementSource } from '../enums/measurement-source.enum';
import { MeasurementPlanService } from '../services/measurementPlan.service';
import { MeasurementRecordService } from '../services/MeasurementRecord.service';
import { MeasurementPlanController } from './measurementPlan.controller';
import { MeasurementRecordController } from './measurementRecord.controller';

const actor = { sub: 'u1', user_id: 'u1', role: UserRole.CAREGIVER };
const patient = { patient_id: 'p2' };

describe('Measurement Patient authorization', () => {
  it('requires edit_measurements before creating a Record', async () => {
    const access = {
      resolvePatientForActor: jest.fn().mockResolvedValue(patient),
    };
    const records = { create: jest.fn().mockResolvedValue({}) };
    const controller = new MeasurementRecordController(
      records as unknown as MeasurementRecordService,
      access as unknown as PatientAccessService,
    );

    const dto = {
      patient_id: 'p2',
      measurement_definition_id: 'd1',
      source: MeasurementSource.MANUAL,
      entered_unit_code: 'kg',
      components: [{ component_key: 'value', value: 70 }],
    };
    await controller.create(actor, dto, 'request-key');
    expect(records.create).toHaveBeenCalledWith(
      actor.user_id,
      patient,
      dto,
      'request-key',
    );
    expect(
      access.resolvePatientForActor.mock.invocationCallOrder[0],
    ).toBeLessThan(records.create.mock.invocationCallOrder[0]);

    expect(access.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.EDIT_MEASUREMENTS,
    );
  });

  it('requires view_measurements before listing Plans', async () => {
    const access = {
      resolvePatientForActor: jest.fn().mockResolvedValue(patient),
    };
    const plans = { list: jest.fn().mockResolvedValue([]) };
    const controller = new MeasurementPlanController(
      plans as unknown as MeasurementPlanService,
      access as unknown as PatientAccessService,
    );

    await controller.list(actor, { patient_id: 'p2' });
    expect(access.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.VIEW_MEASUREMENTS,
    );
  });

  it('does not call Measurement service after unauthorized access', async () => {
    const access = {
      resolvePatientForActor: jest
        .fn()
        .mockRejectedValue(new ForbiddenException()),
    };
    const records = { list: jest.fn() };
    const controller = new MeasurementRecordController(
      records as unknown as MeasurementRecordService,
      access as unknown as PatientAccessService,
    );

    await expect(controller.list(actor, { patient_id: 'p2' })).rejects.toThrow(
      ForbiddenException,
    );
    expect(records.list).not.toHaveBeenCalled();
  });
  it('resolves the query patient and rejects conflicting patient identifiers', async () => {
    const access = {
      resolvePatientForActor: jest.fn().mockResolvedValue(patient),
    };
    const records = { create: jest.fn().mockResolvedValue({}) };
    const controller = new MeasurementRecordController(
      records as unknown as MeasurementRecordService,
      access as unknown as PatientAccessService,
    );
    const dto = {
      measurement_definition_id: 'd1',
      source: MeasurementSource.MANUAL,
      entered_unit_code: 'kg',
      components: [{ component_key: 'value', value: 70 }],
    };
    await controller.create(actor, dto, 'key', { patient_id: 'p2' });
    expect(access.resolvePatientForActor).toHaveBeenCalledWith(
      actor,
      'p2',
      CaregiverPermission.EDIT_MEASUREMENTS,
    );
    await expect(
      controller.create(actor, { ...dto, patient_id: 'p1' }, 'key', {
        patient_id: 'p2',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(records.create).toHaveBeenCalledTimes(1);
  });
});
