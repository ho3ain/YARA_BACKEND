import { SymptomSubjectService } from './symptomSubject.service';
import { BadRequestException } from '@nestjs/common';

describe('SymptomSubjectService', () => {
  const subject = new SymptomSubjectService();

  it('accepts undefined or empty profile_id', () => {
    expect(subject.validateLegacyProfile('p1')).toBeNull();
    expect(subject.validateLegacyProfile('p1', null)).toBeNull();
    expect(subject.validateLegacyProfile('p1', '')).toBeNull();
  });

  it('accepts profile_id equal to patient_id', () => {
    expect(subject.validateLegacyProfile('p1', 'p1')).toBe('p1');
  });

  it('rejects profile_id different from patient_id', () => {
    expect(() => subject.validateLegacyProfile('p1', 'p2')).toThrow(
      BadRequestException,
    );
  });
});
