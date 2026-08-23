import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from '../../../entities/measurement/measurement-plan.entity';
import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { AuditService } from '../../audit/services/audit.service';
import { MeasurementSource } from '../enums/measurement-source.enum';
import { MeasurementRecordService } from './MeasurementRecord.service';
import { MeasurementSubjectService } from './measurementSubject.service';
import { MeasurementUnitConversionService } from './measurementUnitConversion.service';

const patient = { patient_id: 'p1' } as Patient;
const definition = {
  id: 'd1',
  is_active: true,
  default_unit_code: 'kg',
  allowed_unit_codes: ['kg'],
} as MeasurementDefinition;
const dto = {
  patient_id: 'p1',
  measurement_definition_id: 'd1',
  measurement_plan_id: 'plan1',
  source: MeasurementSource.MANUAL,
  entered_unit_code: 'kg',
  components: [{ component_key: 'value', value: 70 }],
};

function setup(plan: MeasurementPlan, transaction?: jest.Mock) {
  const dataSource = {
    transaction: transaction ?? jest.fn(),
  } as unknown as DataSource;
  return new MeasurementRecordService(
    dataSource,
    { log: jest.fn() } as unknown as AuditService,
    {} as Repository<MeasurementRecord>,
    {
      findOne: jest.fn().mockResolvedValue(plan),
    } as unknown as Repository<MeasurementPlan>,
    {
      findOne: jest.fn().mockResolvedValue(definition),
    } as unknown as Repository<MeasurementDefinition>,
    {
      normalizeComponents: jest.fn().mockResolvedValue({
        normalized_unit_code: 'kg',
        components: [
          {
            component_key: 'value',
            value: 70,
            normalized_value: 70,
          },
        ],
      }),
    } as unknown as MeasurementUnitConversionService,
    {
      validateLegacyRecipient: jest.fn(),
    } as unknown as MeasurementSubjectService,
  );
}

describe('MeasurementRecordService consistency', () => {
  it('rejects a Record whose Plan belongs to another Patient', async () => {
    const service = setup({
      id: 'plan1',
      patient_id: 'other',
      measurement_definition_id: 'd1',
    } as MeasurementPlan);

    await expect(service.create('u1', patient, dto)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('maps concurrent duplicate component constraint to ConflictException', async () => {
    const transaction = jest.fn().mockRejectedValue({ code: '23505' });
    const service = setup(
      {
        id: 'plan1',
        patient_id: 'p1',
        measurement_definition_id: 'd1',
      } as MeasurementPlan,
      transaction,
    );

    await expect(service.create('u1', patient, dto)).rejects.toThrow(
      ConflictException,
    );
  });
});
