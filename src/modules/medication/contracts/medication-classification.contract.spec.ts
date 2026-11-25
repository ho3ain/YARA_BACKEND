import { isAuthoritativeInjectableMedication } from './medication-classification.contract';

describe('Authoritative Injection Classification Contract', () => {
  it('identifies injectable medication by explicit metadata', () => {
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Custom formulation',
        metadata: { is_injectable: true },
      }),
    ).toBe(true);

    expect(
      isAuthoritativeInjectableMedication({
        name: 'Insulin pen',
        metadata: { is_injectable: false },
      }),
    ).toBe(false);
  });

  it('identifies injectable medication by explicit injectable route', () => {
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Drug X',
        route: 'subcutaneous',
      }),
    ).toBe(true);
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Drug Y',
        route: 'intramuscular',
      }),
    ).toBe(true);
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Drug Z',
        route: 'تزریقی',
      }),
    ).toBe(true);
  });

  it('strictly rejects non-injectable routes even if drug name has injection keywords', () => {
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Oral Insulin Research Tablet',
        dosageForm: 'tablet',
        route: 'oral',
      }),
    ).toBe(false);

    expect(
      isAuthoritativeInjectableMedication({
        name: 'Methotrexate topical gel',
        dosageForm: 'gel',
        route: 'topical',
      }),
    ).toBe(false);

    expect(
      isAuthoritativeInjectableMedication({
        name: 'Salbutamol Inhaler',
        dosageForm: 'inhaler',
        route: 'inhalation',
      }),
    ).toBe(false);
  });

  it('identifies injectable medication by dosage form', () => {
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Adalimumab',
        dosageForm: 'prefilled_syringe',
      }),
    ).toBe(true);
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Growth Hormone',
        dosageForm: 'auto_injector',
      }),
    ).toBe(true);
    expect(
      isAuthoritativeInjectableMedication({
        name: 'B12',
        dosageForm: 'آمپول',
      }),
    ).toBe(true);
  });

  it('rejects ambiguous or incomplete data', () => {
    expect(isAuthoritativeInjectableMedication({})).toBe(false);
    expect(
      isAuthoritativeInjectableMedication({
        name: 'Unspecified multivitamin',
      }),
    ).toBe(false);
  });
});
