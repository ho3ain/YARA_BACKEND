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
   * Submit Report for violation.
   */
  async submitReport(
    reporterUserId: string,
    communityId: string,
    dto: CreateReportDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(reporterUserId, async (manager) => {
      // Verify community exists
      const community = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT community_id, provider_user_id FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!community) {
        throw new NotFoundException('Community not found');
      }

      const report = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.community_reports (
             reporter_user_id, community_id, target_type, target_id,
             violation_category, description, status, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, 'SUBMITTED', now(), now())
           RETURNING *`,
          [
            reporterUserId,
            communityId,
            dto.target_type,
            dto.target_id,
            dto.violation_category,
            dto.description ?? null,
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

      return report;
    });
  }

  /**
   * List Reports (Community Moderator or Platform Admin).
   */
  async listReports(
    actorUserId: string,
    filters: { communityId?: string; status?: string; limit?: number; offset?: number },
    isAdmin = false,
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.communityId) {
        if (!isAdmin) {
          const [membership] = await manager.query<Record<string, unknown>[]>(
            `SELECT role FROM community.community_memberships
             WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
            [filters.communityId, actorUserId],
          );
          if (!membership || (membership.role !== 'OWNER' && membership.role !== 'MODERATOR')) {
            throw new ForbiddenException('Only community staff or platform admin can view reports');
          }
        }
        conditions.push(`r.community_id = $${pIdx++}`);
        params.push(filters.communityId);
      } else if (!isAdmin) {
        throw new ForbiddenException('Admin role required to view all platform reports');
      }

      if (filters.status) {
        conditions.push(`r.status = $${pIdx++}`);
        params.push(filters.status);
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
        `SELECT r.*,
                c.name as community_name,
                COALESCE(pat.first_name, d.first_name, '') as reporter_first_name,
                COALESCE(pat.last_name, d.last_name, '') as reporter_last_name
         FROM community.community_reports r
         JOIN community.communities c ON c.community_id = r.community_id
         LEFT JOIN user_profiles.patients pat ON pat.user_id = r.reporter_user_id
         LEFT JOIN user_profiles.doctors d ON d.user_id = r.reporter_user_id
         WHERE ${whereClause}
         ORDER BY r.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }

  /**
   * Resolve Report (Moderator or Admin).
   */
  async resolveReport(
    actorUserId: string,
    reportId: string,
    dto: ResolveReportDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const [report] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_reports WHERE report_id = $1 LIMIT 1`,
        [reportId],
      );
      if (!report) {
        throw new NotFoundException('Report not found');
      }

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_reports
         SET status = $2,
             resolution_reason = $3,
             resolved_at = now(),
             resolved_by = $4,
             updated_at = now()
         WHERE report_id = $1
         RETURNING *`,
        [reportId, dto.status, dto.resolution_reason ?? null, actorUserId],
      );

      await this.audit.logCommunityAction(manager, {
        action: `REPORT_${dto.status}`,
        communityId: report.community_id as string,
        performedBy: actorUserId,
        payload: { report_id: reportId, resolution_reason: dto.resolution_reason },
      });

      return updated;
    });
  }
}
