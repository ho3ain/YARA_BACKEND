import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { hashIp } from '../mail/mail-transport.interface';
import { HealthDataConsentGuard } from '../../consents/guards/health-data-consent.guard';
import { ExportProgressPdfDto } from '../dto/progress-export-pdf.dto';
import { ProgressQueryDto } from '../dto/progress-query.dto';
import {
  ProgressSectionPatchDto,
  ProgressViewConfigQueryDto,
  UpdateProgressViewConfigDto,
} from '../dto/progress-view-config.dto';
import {
  CreateProgressShareCodeDto,
  ListProgressShareCodesQueryDto,
  RedeemProgressShareCodeDto,
} from '../dto/progress-share.dto';
import { ProgressPersonDto } from '../dto/progress-person-response.dto';
import { ProgressAccessService } from '../services/progress-access.service';
import { ProgressAggregationService } from '../services/progress-aggregation.service';
import { ProgressExportService } from '../services/progress-export.service';
import { ProgressShareCodeService } from '../services/progress-share-code.service';

/**
 * ProgressController — the read model behind the Health Progress dashboard.
 *
 * Every route here takes `patient_id` as *input* and treats it as a request,
 * never as authority: `ProgressAccessService` re-resolves the subject from the
 * JWT (self vs. linked patients) and enforces the per-tab caregiver permission
 * before any query runs. `@Roles` alone is not the guard here — several
 * endpoints in this codebase omit `doctor`/`caregiver` from their decorator, so
 * relying on the decorator would be an IDOR waiting to happen.
 */
@ApiTags('progress')
@ApiBearerAuth('bearer')
@Controller('progress')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'doctor')
export class ProgressController {
  constructor(
    private readonly access: ProgressAccessService,
    private readonly aggregation: ProgressAggregationService,
    private readonly exportService: ProgressExportService,
    private readonly share: ProgressShareCodeService,
  ) {}

  @Get('persons')
  @ApiOperation({
    summary: 'Health subjects whose progress this account may open',
    description:
      "Server-driven person picker: the actor's own profile first, then every " +
      'linked patient, each with the tab set the actor may actually read.',
  })
  @ApiOkResponse({
    description: 'Person list (never empty for a valid account).',
    type: [ProgressPersonDto],
  })
  persons(@AuthUser() actor: AuthenticatedUser) {
    return this.access.listPersons(actor);
  }

  @Get('aggregate')
  @ApiOperation({
    summary: 'Aggregated dashboard payload for one tab (or all readable tabs)',
    description:
      'Day grouping, month bucketing and Jalali labels are computed in the ' +
      'subject timezone. `share_code` switches authorization to a share grant.',
  })
  aggregate(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ProgressQueryDto,
    @Ip() ip: string,
  ) {
    // `share_code` (when present) rides into the service, where the grant is
    // resolved — one authorization path, not two.
    return this.aggregation.aggregate(actor, query, { ip });
  }

  @Get('months')
  @ApiOperation({
    summary: 'Months that actually contain data (the export picker)',
    description:
      'The only source of truth for the PDF month picker: months without data ' +
      'are never offered, and future months are excluded.',
  })
  months(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ProgressViewConfigQueryDto,
  ) {
    return this.exportService.months(actor, query.patient_id);
  }

  @Get('view-config')
  @ApiOperation({
    summary: 'Saved layout (list/chart mode, hidden cards, ranges)',
  })
  viewConfig(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ProgressViewConfigQueryDto,
  ) {
    return this.aggregation.viewConfigSnapshot(actor, query.patient_id);
  }

  @Put('view-config')
  @ApiOperation({
    summary: 'Persist the layout for this (account, subject) pair',
    description:
      'Save is explicit (the ✓ in customize mode). Unknown section ids are ' +
      'dropped, not echoed back, so a removed metric cannot wedge the screen.',
  })
  updateViewConfig(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateProgressViewConfigDto,
  ) {
    return this.aggregation.updateViewConfig(actor, dto);
  }

  @Put('view-config/sections/:sectionId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Per-card override from the three-dot menu (hide / time range)',
  })
  patchSection(
    @AuthUser() actor: AuthenticatedUser,
    @Param('sectionId') sectionId: string,
    @Body() dto: ProgressSectionPatchDto,
  ) {
    return this.aggregation.patchSection(actor, {
      patient_id: dto.patient_id,
      section_id: sectionId,
      hidden: dto.hidden,
      range: dto.range,
      from: dto.from ?? undefined,
      to: dto.to ?? undefined,
    });
  }

  // ------------------------------------------------------------------ export

  @Post('export/pdf')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Render a month of progress and email it as a PDF',
    description:
      'Metadata-only response (the idempotency layer stores responses verbatim, ' +
      'so no PDF bytes). The month is validated against the available-months ' +
      'list; a duplicate request for the same month is rejected with 409.',
  })
  exportPdf(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ExportProgressPdfDto,
  ) {
    return this.exportService.exportPdf(actor, dto);
  }

  // -------------------------------------------------------------- share codes

  @Post('share-codes')
  @HttpCode(HttpStatus.CREATED)
  // Outbound health data: refused unless the account granted the HEALTH_DATA
  // consent (SET-013). Revoking it must stop NEW shares, so the check sits on the
  // create route only — existing codes stay revocable, and the owner can always
  // revoke them from the same screen.
  @UseGuards(HealthDataConsentGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Generate a 6-digit "view online" code',
    description:
      'Cryptographically random, stored only as a SHA-256 hash, expiring, and ' +
      'single use by default. The plaintext is returned exactly once.',
  })
  createShareCode(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateProgressShareCodeDto,
  ) {
    return this.share.generateForActor(actor, dto);
  }

  @Get('share-codes')
  @ApiOperation({
    summary: 'Active codes issued by this account for a subject',
  })
  listShareCodes(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ListProgressShareCodesQueryDto,
  ) {
    return this.share.listForActor(actor, query);
  }

  @Post('share-codes/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a code (access dies on the next read)' })
  revokeShareCode(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('patient_id') patientId: string,
  ) {
    return this.share.revoke(actor, id, patientId);
  }

  @Post('share-codes/redeem')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Redeem a code and open the granted read-only view',
    description:
      'Locked per code after a few failures (10^6 codes are enumerable), the hash ' +
      'is compared in constant time, and every attempt is logged.',
  })
  redeem(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: RedeemProgressShareCodeDto,
    @Ip() ip: string,
  ) {
    return this.share.redeemForActor(actor, dto.code, { ipHash: hashIp(ip) });
  }
}
