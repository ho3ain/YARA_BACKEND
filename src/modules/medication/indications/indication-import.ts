/** Strict, deliberately small import contract. It contains no clinical facts. */
export type ConditionInput = {
  condition_id: string;
  name: string;
  category: string | null;
};
export type IndicationInput = {
  medication_id: string;
  condition_id: string;
  source_reference: string;
  reviewed_by: string;
  reviewed_at: string;
};
export type IndicationImport = {
  version: 1;
  conditions: ConditionInput[];
  indications: IndicationInput[];
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function str(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= max &&
    value === value.trim()
  );
}
export function validateIndicationImport(input: unknown): IndicationImport {
  if (
    !record(input) ||
    input.version !== 1 ||
    !Array.isArray(input.conditions) ||
    !Array.isArray(input.indications)
  )
    throw new Error('Expected version 1, conditions[] and indications[]');
  const ids = new Set<string>();
  for (const c of input.conditions) {
    if (
      !record(c) ||
      typeof c.condition_id !== 'string' ||
      !uuid.test(c.condition_id) ||
      !str(c.name, 255) ||
      !(c.category === null || str(c.category, 100))
    )
      throw new Error('Invalid condition row');
    const id = c.condition_id.toLowerCase();
    if (ids.has(id)) throw new Error('Duplicate condition_id');
    ids.add(id);
  }
  const pairs = new Set<string>();
  for (const i of input.indications) {
    if (
      !record(i) ||
      typeof i.medication_id !== 'string' ||
      !uuid.test(i.medication_id) ||
      typeof i.condition_id !== 'string' ||
      !uuid.test(i.condition_id) ||
      !str(i.source_reference, 4000) ||
      !str(i.reviewed_by, 255) ||
      typeof i.reviewed_at !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
        i.reviewed_at,
      ) ||
      Number.isNaN(Date.parse(i.reviewed_at))
    )
      throw new Error('Invalid reviewed indication row');
    const key = `${i.medication_id.toLowerCase()}:${i.condition_id.toLowerCase()}`;
    if (pairs.has(key)) throw new Error('Duplicate medication/condition pair');
    pairs.add(key);
  }
  return input as IndicationImport;
}
