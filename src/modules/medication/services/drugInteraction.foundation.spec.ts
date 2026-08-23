import { BadRequestException } from '@nestjs/common';
import { canonicalMedicationPair } from './drugInteraction.service';

describe('canonicalMedicationPair', () => {
  it('stores both directions in one deterministic order', () => {
    expect(canonicalMedicationPair('b', 'a')).toEqual(['a', 'b']);
    expect(canonicalMedicationPair('a', 'b')).toEqual(['a', 'b']);
  });

  it('rejects a medication self-pair', () => {
    expect(() => canonicalMedicationPair('a', 'a')).toThrow(
      BadRequestException,
    );
  });
});
