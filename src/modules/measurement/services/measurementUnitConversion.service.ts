import { Injectable } from '@nestjs/common';

@Injectable()
export class MeasurementUnitConversionService {
  normalizeValue(value: number, enteredMeta: any): number {
    if (!enteredMeta?.multiplyFactor) return value;
    return value * enteredMeta.multiplyFactor;
  }
}
