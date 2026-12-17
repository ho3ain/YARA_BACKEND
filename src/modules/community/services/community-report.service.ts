import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  ReportStatus,
  ReportTargetType,
  ViolationCategory,
  ModerationCaseStatus,
  ModerationCasePriority,
  ModerationRiskCategory,
  COMMUNITY_RLS_CONTEXT,
  unwrapRow,
  unwrapRows,
} from '../constants/community.constants';
import {
  CreateReportDto,
  ResolveReportDto,
} from '../dtos/report-moderation.dto';
import { CommunityEventsService } from './community-events.service';
import { CommunityAuditService } from './community-audit.service';

export interface ReportInternalNote {
  noteId: string;
  authorAdminId: string;
  noteText: string;
  createdAt: string;
}

@Injectable()
export class CommunityReportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: CommunityEventsService,
    private readonly audit: CommunityAuditService,
  ) {}

  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, COMMUNITY_RLS_CONTEXT],
      );
      return fn(manager);
    });
  }

  /**
   * Maps violation category to operational risk route and priority.
   */
  private mapViolationToRisk(category: ViolationCategory): {
    riskCategory: ModerationRiskCategory;
    priority: ModerationCasePriority;
  } {
    switch (category) {
      case ViolationCategory.PRIVACY_VIOLATION:
        return {
          riskCategory: ModerationRiskCategory.URGENT_PRIVACY,
          priority: ModerationCasePriority.URGENT,
        };
      case ViolationCategory.HEALTH_MISINFORMATION:
        return {
          riskCategory: ModerationRiskCategory.CLINICAL_SAFETY,
          priority: ModerationCasePriority.HIGH,
        };
      case ViolationCategory.THREATS:
      case ViolationCategory.HARASSMENT:
        return {
          riskCategory: ModerationRiskCategory.USER_SAFETY,
          priority: ModerationCasePriority.HIGH,
        };
      case ViolationCategory.IMPERSONATION:
        return {
          riskCategory: ModerationRiskCategory.CREDENTIAL_REVIEW,
          priority: ModerationCasePriority.MEDIUM,
        };
      case ViolationCategory.FRAUD:
        return {
          riskCategory: ModerationRiskCategory.TRUST_AND_SAFETY,
          priority: ModerationCasePriority.MEDIUM,
        };
      case ViolationCategory.SPAM:
      default:
        return {
          riskCategory: ModerationRiskCategory.STANDARD,
          priority: ModerationCasePriority.LOW,
        };
    }
  }

  /**
   * Submit Report for violation with anti-abuse, deduplication, and Case aggregation.
   */
  async submitReport(
    reporterUserId: string,
    communityId: string,
    dto: CreateReportDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(reporterUserId, async (manager) => {
      // 1. Verify community exists
      const community = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT community_id, provider_user_id FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!community) {
        throw new NotFoundException('Community not found');
      }

      // 2. Prevent duplicate open reports by the same user for the same target
      const [existingOpen] = await manager.query<Record<string, unknown>[]>(
        `SELECT report_id, case_id FROM community.community_reports
         WHERE reporter_user_id = $1 AND target_type = $2 AND target_id = $3
           AND status IN ('SUBMITTED', 'TRIAGED', 'UNDER_REVIEW') LIMIT 1`,
        [reporterUserId, dto.target_type, dto.target_id],
      );
      if (existingOpen) {
        return {
          report_id: existingOpen.report_id,
          case_id: existingOpen.case_id,
          message: 'گزارش شما قبلاً ثبت شده و در صف بررسی تیم نظارت قرار دارد.',
          status: 'UNDER_REVIEW',
        };
      }

      // 3. Find or Create aggregated Moderation Case
      const { riskCategory, priority } = this.mapViolationToRisk(dto.violation_category);

      let caseId: string | null = null;
      const [activeCase] = await manager.query<Record<string, unknown>[]>(
        `SELECT case_id, reports_count FROM community.community_moderation_cases
         WHERE target_type = $1 AND target_id = $2 AND status NOT IN ('CLOSED', 'ACTIONED', 'REJECTED')
         LIMIT 1`,
        [dto.target_type, dto.target_id],
      );

      if (activeCase) {
        caseId = activeCase.case_id as string;
        await manager.query(
          `UPDATE community.community_moderation_cases
           SET reports_count = reports_count + 1, updated_at = now()
           WHERE case_id = $1`,
          [caseId],
        );
      } else {
        const [newCase] = await manager.query<Record<string, unknown>[]>(
          `INSERT INTO community.community_moderation_cases (
             community_id, target_type, target_id, risk_category, status, priority, reports_count, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, 'OPEN', $5, 1, now(), now())
           RETURNING case_id`,
          [communityId, dto.target_type, dto.target_id, riskCategory, priority],
        );
        if (newCase) {
          caseId = newCase.case_id as string;
        }
      }

      // 4. Insert individual Report record linked to Case
      const report = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.community_reports (
             reporter_user_id, community_id, target_type, target_id,
             violation_category, description, status, case_id, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, 'SUBMITTED', $7, now(), now())
           RETURNING *`,
          [
            reporterUserId,
            communityId,
            dto.target_type,
            dto.target_id,
            dto.violation_category,
            dto.description ?? null,
            caseId,
          ],
        ),
      );
      if (!report) {
        throw new BadRequestException('Failed to submit report');
      }

      const reportId = report.report_id as string;

      await this.events.reportSubmitted(manager, {
        communityId,
        reportId,
        targetType: dto.target_type,
        targetId: dto.target_id,
        recipientUserId: (community.provider_user_id as string) ?? reporterUserId,
      });

      return {
        ...report,
        case_id: caseId,
      };
    });
  }

  /**
   * List Moderation Reports with filters.
   */
  async listReports(
    actorUserId: string,
    filters: { status?: string; communityId?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.status) {
        conditions.push(`r.status = $${pIdx++}`);
        params.push(filters.status);
      }
      if (filters.communityId) {
        conditions.push(`r.community_id = $${pIdx++}`);
        params.push(filters.communityId);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_reports r WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT r.*, c.name as community_name
         FROM community.community_reports r
         LEFT JOIN community.communities c ON c.community_id = r.community_id
         WHERE ${whereClause}
         ORDER BY r.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items: unwrapRows(items), total };
    });
  }

  /**
   * List aggregated Moderation Cases (Panel view).
   */
  async listCases(
    adminUserId: string,
    filters: { status?: string; riskCategory?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(adminUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.status) {
        conditions.push(`mc.status = $${pIdx++}`);
        params.push(filters.status);
      }
      if (filters.riskCategory) {
        conditions.push(`mc.risk_category = $${pIdx++}`);
        params.push(filters.riskCategory);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_moderation_cases mc WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT mc.*, c.name as community_name
         FROM community.community_moderation_cases mc
         LEFT JOIN community.communities c ON c.community_id = mc.community_id
         WHERE ${whereClause}
         ORDER BY mc.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items: unwrapRows(items), total };
    });
  }

  /**
   * Resolve Report (Admin/Moderator).
   */
  async resolveReport(
    adminUserId: string,
    reportId: string,
    dto: ResolveReportDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(adminUserId, async (manager) => {
      const report = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.community_reports WHERE report_id = $1 LIMIT 1`,
          [reportId],
        ),
      );
      if (!report) {
        throw new NotFoundException('Report not found');
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.community_reports
           SET status = $2,
               resolved_by = $3,
               resolved_at = now(),
               resolution_reason = $4,
               updated_at = now()
           WHERE report_id = $1
           RETURNING *`,
          [reportId, dto.status, adminUserId, dto.resolution_reason ?? null],
        ),
      );

      // If linked to a case, check if case can be resolved
      if (report.case_id) {
        await manager.query(
          `UPDATE community.community_moderation_cases
           SET status = $2, decision = $2, decision_reason = $3, closed_at = now(), closed_by = $4, updated_at = now()
           WHERE case_id = $1`,
          [report.case_id, dto.status, dto.resolution_reason ?? null, adminUserId],
        );
      }

      await this.audit.logCommunityAction(manager, {
        action: `REPORT_${dto.status}`,
        communityId: report.community_id as string,
        performedBy: adminUserId,
        payload: { report_id: reportId, resolution_reason: dto.resolution_reason },
      });

      return updated ?? {};
    });
  }
}
