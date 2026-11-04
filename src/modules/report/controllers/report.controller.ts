import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ReportQueryDto } from '../dto/report-query.dto';
import { ReportAccessService } from '../services/report-access.service';

@ApiTags('care-reports')
@ApiBearerAuth('bearer')
@Controller('care-reports')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
export class ReportController {
  constructor(private readonly reports: ReportAccessService) {}

  private rejectUnknownQuery(request: Request) {
    // The global whitelist may have stripped properties before the route pipe
    // runs. Inspect only raw query *keys*, never log or forward their values.
    const allowed = new Set(['from', 'to', 'patient_medication_id', 'limit']);
    const params = new URLSearchParams(
      request.originalUrl.split('?', 2)[1] ?? '',
    );
    for (const key of params.keys()) {
      if (!allowed.has(key))
        throw new BadRequestException('Unexpected report query parameter');
    }
  }

  @Get(':patientId/intakes')
  intakes(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    query: ReportQueryDto,
    @Req() request: Request,
  ) {
    this.rejectUnknownQuery(request);
    return this.reports.listIntakes(actor, patientId, query);
  }

  @Get(':patientId/adherence')
  adherence(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    query: ReportQueryDto,
    @Req() request: Request,
  ) {
    this.rejectUnknownQuery(request);
    return this.reports.adherenceSummary(actor, patientId, query);
  }
}
