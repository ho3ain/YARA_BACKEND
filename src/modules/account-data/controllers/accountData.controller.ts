import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ACCOUNT_ACTOR } from '../actor.decorator';
import type { AccountActor } from '../actor.decorator';
import { InstallOrJwtGuard } from '../guards/install-or-jwt.guard';
import { ExportStatusDto } from '../dto/export-status.dto';
import { RequestCsvExportDto } from '../dto/export-request.dto';
import { EraseAccountDataDto } from '../dto/erase-account-data.dto';
import { AccountEraseService } from '../services/accountErase.service';
import { DataExportService } from '../services/dataExport.service';
import { VerificationChallengeService } from '../../security/services/verificationChallenge.service';

/**
 * The data-portability surface behind «حساب و پشتیبان‌گیری» and
 * «حریم خصوصی و داده‌های من».
 *
 * Two guards, deliberately: export endpoints also accept an installation
 * identity (a guest must be able to read a real quota), while the inventory and
 * the erasure require a real account — there is nothing to erase for an
 * installation that owns no rows, and answering such a call would be theatre.
 */
@ApiTags('account')
@Controller('account')
export class AccountDataController {
  constructor(
    private readonly exports: DataExportService,
    private readonly erase: AccountEraseService,
    private readonly challenges: VerificationChallengeService,
  ) {}

  @ApiBearerAuth('bearer')
  @UseGuards(InstallOrJwtGuard)
  @Get('export/status')
  @HttpCode(200)
  @ApiOkResponse({ type: ExportStatusDto })
  @ApiOperation({
    summary: 'Export allowance for this account or installation',
    description:
      'used/limit/remaining are computed from auth.data_export_jobs; the client must render them as-is.',
  })
  async exportStatus(
    @ACCOUNT_ACTOR() actor: AccountActor,
  ): Promise<ExportStatusDto> {
    return this.exports.status(actor);
  }

  @ApiBearerAuth('bearer')
  @UseGuards(InstallOrJwtGuard)
  @Post('export/csv')
  @HttpCode(202)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Mail a CSV of everything the caller owns',
    description:
      'Quota, cooldown and the per-IP window are enforced here. Fails with NO_DATA_TO_EXPORT rather than mailing an empty file.',
  })
  async requestCsv(
    @ACCOUNT_ACTOR() actor: AccountActor,
    @Body() dto: RequestCsvExportDto,
    @Req() request: Request,
  ) {
    return this.exports.request(actor, dto.email, request.ip ?? null);
  }

  @ApiBearerAuth('bearer')
  @UseGuards(InstallOrJwtGuard)
  @Get('export/jobs/:exportId')
  @HttpCode(200)
  async job(
    @ACCOUNT_ACTOR() actor: AccountActor,
    @Param('exportId') exportId: string,
  ) {
    const job = await this.exports.getJob(actor, exportId);
    return {
      export_id: job.export_id,
      status: job.status,
      error_code: job.error_code,
      row_count: job.row_count,
      created_at: job.created_at.toISOString(),
      completed_at: job.completed_at ? job.completed_at.toISOString() : null,
    };
  }

  @ApiBearerAuth('bearer')
  @UseGuards(JwtAccessGuard)
  @Get('data/manifest')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What the server holds about this account, table by table',
    description:
      'Counts come from schema introspection so a new table cannot be forgotten by this screen.',
  })
  async manifest(@AuthUser() actor: AuthenticatedUser) {
    return this.erase.preview(actor.user_id);
  }

  @ApiBearerAuth('bearer')
  @UseGuards(JwtAccessGuard)
  @Post('data/erase/challenge')
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Send the one-time code needed to erase an account without a password',
  })
  async eraseChallenge(@AuthUser() actor: AuthenticatedUser) {
    return this.challenges.issue(actor.user_id, 'account_erase');
  }

  @ApiBearerAuth('bearer')
  @UseGuards(JwtAccessGuard)
  @Post('data/erase/challenge/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Check the emailed code and receive the single-use verifier',
    description:
      'Wrong, expired and already-used codes all answer the same 403, so the response cannot be used to tell which. The verifier is what `POST /account/data/erase` accepts.',
  })
  async eraseChallengeVerify(
    @AuthUser() actor: AuthenticatedUser,
    @Body() body: { code: string },
  ) {
    return this.challenges.verify(
      actor.user_id,
      'account_erase',
      String(body?.code ?? ''),
    );
  }

  @ApiBearerAuth('bearer')
  @UseGuards(JwtAccessGuard)
  @Post('data/erase')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Permanently delete every row this account owns',
    description:
      'Requires the exact confirmation phrase plus a current password or a fresh email verifier. Irreversible; a residual row aborts with ERASE_INCOMPLETE.',
  })
  async eraseData(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: EraseAccountDataDto,
    @Query('preview') preview?: string,
  ) {
    if (preview === '1') {
      return { preview: await this.erase.preview(actor.user_id) };
    }
    return this.erase.erase(actor.user_id, dto);
  }
}
