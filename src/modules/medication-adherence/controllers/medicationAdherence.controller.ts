import { Controller, Get, Param, Query, ParseUUIDPipe } from '@nestjs/common';

import { MedicationAdherenceAnalyticsService } from '../services/medicationAdherenceAnalytics.service';
import { MedicationAdherenceQueryService } from '../services/medicationAdherenceQuery.service';
import { AdherenceQueryDto } from '../dto/adherence-query.dto';

@Controller('medication-adherence')
export class MedicationAdherenceController {
  constructor(
    private readonly analyticsService: MedicationAdherenceAnalyticsService,
    private readonly queryService: MedicationAdherenceQueryService,
  ) {}

  /**
   * خلاصه وضعیت پایبندی + امتیاز + استریک
   */
  @Get(':patientMedicationId/summary')
  async getSummary(
    @Param('patientMedicationId', new ParseUUIDPipe())
    patientMedicationId: string,
  ) {
    return this.analyticsService.getAdherenceSummary(patientMedicationId);
  }

  /**
   * تایم‌لاین کامل پایبندی با فیلتر و صفحه‌بندی
   * مناسب برای تقویم یا جدول
   */
  @Get(':patientMedicationId/timeline')
  async getTimeline(
    @Param('patientMedicationId', new ParseUUIDPipe())
    patientMedicationId: string,
    @Query() query: AdherenceQueryDto,
  ) {
    return this.queryService.getPatientAdherence(patientMedicationId, query);
  }

  /**
   * گزارش هفتگی
   */
  @Get(':patientMedicationId/weekly-report')
  async getWeeklyReport(
    @Param('patientMedicationId', new ParseUUIDPipe())
    patientMedicationId: string,
  ) {
    return this.analyticsService.getWeeklyReport(patientMedicationId);
  }

  /**
   * گزارش ماهانه
   */
  @Get(':patientMedicationId/monthly-report')
  async getMonthlyReport(
    @Param('patientMedicationId', new ParseUUIDPipe())
    patientMedicationId: string,
  ) {
    return this.analyticsService.getMonthlyReport(patientMedicationId);
  }

  /**
   * فقط آمار سریع (برای کارت داشبورد)
   */
  @Get(':patientMedicationId/status-counts')
  async getStatusCounts(
    @Param('patientMedicationId', new ParseUUIDPipe())
    patientMedicationId: string,
    @Query() query: AdherenceQueryDto,
  ) {
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;

    return this.queryService.getStatusCounts(patientMedicationId, from, to);
  }
}
