import { Injectable } from '@nestjs/common';

@Injectable()
export class MedicationRefillPolicyService {
  private static readonly MS_PER_DAY = 24 * 60 * 60 * 1000;

  getPharmacyLeadTimeDays(): number {
    return 2;
  }

  getRefillWindowDays(): number {
    return 3;
  }

  shouldTriggerRefill(depletionDate: Date | null | undefined): boolean {
    if (!depletionDate) {
      return false;
    }

    const depletionTime = depletionDate.getTime();

    if (Number.isNaN(depletionTime)) {
      return false;
    }

    const lead = this.getPharmacyLeadTimeDays();
    const window = this.getRefillWindowDays();

    if (lead < 0 || window < 0) {
      return false;
    }

    const now = new Date();

    const triggerDate = new Date(
      depletionTime -
        (lead + window) * MedicationRefillPolicyService.MS_PER_DAY,
    );

    return now >= triggerDate;
  }
}
