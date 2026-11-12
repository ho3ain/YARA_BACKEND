import {
  BadRequestException,
  Controller,
  Get,
  Ip,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ProgressShareViewQueryDto } from '../dto/progress-query.dto';
import { ProgressAggregationService } from '../services/progress-aggregation.service';
import { ProgressShareCodeService } from '../services/progress-share-code.service';

/**
 * ProgressShareViewController — reading a dashboard through a share code.
 *
 * Why these routes exist separately from `/progress/*`: a share read has a
 * different authorization source (the code, not the caller's caregiver links),
 * and it must never accept a `patient_id` that differs from the one the code was
 * issued for. Keeping them in their own controller makes that impossible to
 * get wrong by accident: `patient_id` is ignored here, and `share_code` is
 * mandatory.
 *
 * The code is re-validated on every request. There is deliberately no session
 * token or cookie: revoking a code or letting it expire kills access on the next
 * read, which is the behaviour a user expects when they press "revoke".
 */
@ApiTags('progress')
@ApiBearerAuth('bearer')
@Controller('progress/share-view')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'doctor')
export class ProgressShareViewController {
  constructor(
    private readonly aggregation: ProgressAggregationService,
    private readonly share: ProgressShareCodeService,
  ) {}

  @Get('granted')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Inspect a share code without consuming it (banner + expiry display)',
  })
  granted(
    @AuthUser() actor: AuthenticatedUser,
    @Query('share_code') shareCode: string,
  ) {
    return this.share.preview(actor, this.requireCode(shareCode));
  }

  @Get('aggregate')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'The granted tabs of a subject, read-only',
    description:
      'The payload shape is identical to `GET /progress/aggregate` so the app ' +
      'reuses one renderer; `subject.access_kind` is `share-code`, which is what ' +
      'the read-only banner keys on. Hidden cards and per-card ranges come from ' +
      "the issuer's saved layout, so the reader sees what the issuer sees.",
  })
  aggregate(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ProgressShareViewQueryDto,
    @Ip() ip: string,
  ) {
    return this.aggregation.aggregate(
      actor,
      {
        // `patient_id` is intentionally NOT forwarded: the grant pins the subject.
        tab: query.tab,
        range: query.range,
        month: query.month,
        from: query.from,
        to: query.to,
        limit: query.limit,
        share_code: this.requireCode(query.share_code),
      },
      { ip },
    );
  }

  /**
   * The code is the only authorization source on this controller, so its shape
   * is enforced here as well as in `ProgressShareViewQueryDto`: `whitelist +
   * transform` does not re-run the parent's `@IsOptional()` skip, and relying on
   * the DTO alone let `GET /progress/share-view/aggregate` with *no* code (or a
   * non-numeric one) reach the service — where a 6-digit space means every
   * malformed value still costs a hash and a lookup.
   */
  private requireCode(shareCode: string | undefined): string {
    const code = typeof shareCode === 'string' ? shareCode.trim() : '';
    if (!/^\d{6}$/.test(code)) {
      throw new BadRequestException({
        code: 'SHARE_CODE_FORMAT',
        message: 'share_code must be exactly 6 digits',
      });
    }
    return code;
  }
}
