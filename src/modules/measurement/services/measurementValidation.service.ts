import { Injectable, BadRequestException } from '@nestjs/common';
import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';

@Injectable()
export class MeasurementValidationService {
  validateFrequency(payload: {
    frequency_type: MeasurementFrequencyType;
    every_x_days?: number;
    week_days?: number[];
    times_of_day?: string[];
  }) {
    const { frequency_type, every_x_days, week_days, times_of_day } = payload;

    if (frequency_type === MeasurementFrequencyType.DAILY) {
      if (!times_of_day?.length) {
        throw new BadRequestException('times_of_day required for DAILY');
      }
    }

    if (frequency_type === MeasurementFrequencyType.EVERY_X_DAYS) {
      if (!every_x_days || every_x_days <= 0) {
        throw new BadRequestException('every_x_days must be > 0');
      }
    }

    if (frequency_type === MeasurementFrequencyType.SPECIFIC_WEEKDAYS) {
      if (!week_days?.length) {
        throw new BadRequestException('week_days required');
      }
    }
  }
}
