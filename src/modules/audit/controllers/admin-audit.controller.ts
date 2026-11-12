import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AuthUser } from '../../../modules/auth/decorators/user.decorator';
import { Permissions } from '../../../modules/auth/decorators/permissions.decorator';
import { JwtAccessGuard } from '../../../modules/auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../../modules/auth/guards/permission.guard';
import type { AuthenticatedUser } from '../../../modules/auth/interfaces/authenticated-user.interface';
import { AuditQueryDto } from '../dtos/audit-query.dto';
import { AdminAuditService } from '../services/admin-audit.service';

/**
 * OPS-033 — the Admin Audit Center.
 *
 *   GET  /admin/audit        → audit.read   (each read self-logs audit.read;
 *                             the self-log cannot recurse — it is a plain
 *                             insert, never re-entering this controller)
 *   POST /admin/audit/export → audit.export (throttled per EXPORT_DEFAULTS,
 *                             hard-capped, masked, itself audited)
 *
 * Gates are permission-only per the locked OPS-011 convention. The roadmap's
 * `support_supervisor` default does not exist in the role vocabulary; the
 * permissions are seeded to `admin` (documented in the phase report).
 */
@ApiTags('audit')
@Controller('admin/audit')
@UseGuards(JwtAccessGuard, PermissionGuard)
@ApiBearerAuth('bearer')
export class AdminAuditController {
  constructor(private readonly adminAudit: AdminAuditService) {}

  @Get()
  @Permissions('audit.read')
  @ApiOperation({
    summary:
      'Audit center — real audit rows only, server-side pagination, stable order, masked payloads; each read is itself audited (recursion-safe)',
  })
  list(@Query() query: AuditQueryDto, @AuthUser() actor: AuthenticatedUser) {
    return this.adminAudit.list(query, actor.user_id);
  }

  @Post('export')
  @Permissions('audit.export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'CSV export — audit.export permission, per-IP window + per-actor cooldown, hard row cap, same payload masking, the export itself audited',
  })
  async export(
    @Query() query: AuditQueryDto,
    @AuthUser() actor: AuthenticatedUser,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const outcome = await this.adminAudit.export(
      query,
      actor.user_id,
      ip || 'unknown',
    );

    if (!outcome.allowed) {
      res.setHeader('Retry-After', String(outcome.retryAfterSec));
      res.status(HttpStatus.TOO_MANY_REQUESTS);
      return {
        code: 'AUDIT_EXPORT_THROTTLED',
        message: 'Too many audit exports; try again later',
        details: { retry_after_sec: outcome.retryAfterSec },
      };
    }

    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader(
      'content-disposition',
      `attachment; filename="audit-export-${Date.now()}.csv"`,
    );
    return outcome.csv;
  }
}
