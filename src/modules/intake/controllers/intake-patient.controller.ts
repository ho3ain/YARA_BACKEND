import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { parseIdempotencyKey } from '../../service-case/services/helpers';
import { AttachmentDto } from '../../service-case/dto/case.dto';
import {
  CreateDependentPatientDto,
  EvaluateCompatibilityDto,
  SaveIntakeAnswersDto,
  StartIntakeWizardDto,
  SubmitIntakeSessionDto,
} from '../dto/intake.dto';
import { IntakeRuntimeService } from '../services/intake-runtime.service';

@ApiTags('intake')
@ApiBearerAuth('bearer')
@Controller('intake')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles(UserRole.PATIENT, UserRole.CAREGIVER)
export class IntakePatientController {
  constructor(private readonly runtime: IntakeRuntimeService) {}

  private optionalKey(raw?: string): string | undefined {
    if (raw === undefined) return undefined;
    return parseIdempotencyKey(raw);
  }

  private requiredKey(raw?: string): string {
    if (raw === undefined) {
      throw new BadRequestException('Idempotency-Key is required');
    }
    return parseIdempotencyKey(raw);
  }

  @Get('topics')
  @ApiOperation({
    summary: 'List published Phase 2 consultation topics and safety metadata',
  })
  listTopics(@AuthUser() actor: AuthenticatedUser) {
    return this.runtime.listPublishedTopics(actor);
  }

  @Get('countries')
  @ApiOperation({
    summary:
      'List PANEL-managed supported countries and jurisdictional availability notices',
  })
  listCountries(@AuthUser() actor: AuthenticatedUser) {
    return this.runtime.listCountries(actor);
  }

  @Get('providers/compatible')
  @ApiOperation({
    summary:
      'List canonically eligible published providers compatible with topic, service authorization, specialty, and physical country',
  })
  listCompatibleProviders(
    @AuthUser() actor: AuthenticatedUser,
    @Query('topic_id') topicId?: string,
    @Query('physical_country_code') physicalCountryCode?: string,
    @Query('service_type_key') serviceTypeKey?: string,
    @Query('service_modality') serviceModality?: string,
  ) {
    return this.runtime.listCompatibleProviders(actor, {
      topic_id: topicId,
      physical_country_code: physicalCountryCode,
      service_type_key: serviceTypeKey,
      service_modality: serviceModality,
    });
  }

  @Get('sessions')
  @ApiOperation({
    summary: 'List intake sessions owned by the current authenticated user',
  })
  listSessions(@AuthUser() actor: AuthenticatedUser) {
    return this.runtime.listSessions(actor);
  }

  @Get('subjects')
  @ApiOperation({
    summary:
      'List self profile and actively consented dependent/represented patients',
  })
  listSubjects(@AuthUser() actor: AuthenticatedUser) {
    return this.runtime.listRepresentedSubjects(actor);
  }

  @Post('dependents')
  @ApiOperation({
    summary:
      'Register a non-account dependent patient linked via Caregiver Connection & Consent',
  })
  createDependent(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateDependentPatientDto,
  ) {
    return this.runtime.createDependentPatient(actor, dto);
  }

  @Post('compatibility/check')
  @ApiOperation({
    summary:
      'Evaluate physical country, safety red-flags, topic & direct-provider compatibility',
  })
  evaluateCompatibility(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: EvaluateCompatibilityDto,
  ) {
    return this.runtime.evaluateCompatibility(actor, dto);
  }

  @Post('wizard/start')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({
    summary:
      'Start Layer-1 Care Matching Wizard, persist pseudonymized matching features, and pin questionnaire version',
  })
  startWizard(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: StartIntakeWizardDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return this.runtime.startSession(actor, dto, this.optionalKey(key));
  }

  @Get('sessions/:session_id')
  @ApiOperation({
    summary:
      'Retrieve intake session with pinned schema snapshot, decrypted answers, and deterministic rule evaluation',
  })
  getSession(
    @AuthUser() actor: AuthenticatedUser,
    @Param('session_id', ParseUUIDPipe) sessionId: string,
  ) {
    return this.runtime.getSession(actor, sessionId);
  }

  @Put('sessions/:session_id/answers')
  @ApiOperation({
    summary:
      'Save encrypted intake answers and append immutable answer revision history',
  })
  saveAnswers(
    @AuthUser() actor: AuthenticatedUser,
    @Param('session_id', ParseUUIDPipe) sessionId: string,
    @Body() dto: SaveIntakeAnswersDto,
  ) {
    return this.runtime.saveAnswers(actor, sessionId, dto);
  }

  @Get('sessions/:session_id/revisions')
  @ApiOperation({
    summary:
      'Inspect immutable answer revision history for an owned intake session',
  })
  getRevisions(
    @AuthUser() actor: AuthenticatedUser,
    @Param('session_id', ParseUUIDPipe) sessionId: string,
  ) {
    return this.runtime.getAnswerRevisions(actor, sessionId);
  }

  @Get('sessions/:session_id/attachments')
  @ApiOperation({
    summary:
      'List canonical ServiceCase attachments linked to this owned intake session',
  })
  listSessionAttachments(
    @AuthUser() actor: AuthenticatedUser,
    @Param('session_id', ParseUUIDPipe) sessionId: string,
  ) {
    return this.runtime.listSessionAttachments(actor, sessionId);
  }

  @Post('sessions/:session_id/attachments')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({
    summary:
      'Upload a clinical document directly from intake via canonical CaseAttachmentService linked to session/question',
  })
  uploadSessionAttachment(
    @AuthUser() actor: AuthenticatedUser,
    @Param('session_id', ParseUUIDPipe) sessionId: string,
    @Body() dto: AttachmentDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return this.runtime.uploadSessionAttachment(actor, sessionId, {
      declaredMimeType: dto.declaredMimeType,
      fileName: dto.fileName,
      contentBase64: dto.contentBase64,
      questionId: dto.questionId,
      documentType: dto.documentType,
      idempotencyKey: this.optionalKey(key),
    });
  }

  @Post('sessions/:session_id/submit')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary:
      'Submit clinical intake session, evaluate deterministic safety rules, and materialize canonical ServiceCase',
  })
  submitSession(
    @AuthUser() actor: AuthenticatedUser,
    @Param('session_id', ParseUUIDPipe) sessionId: string,
    @Body() dto: SubmitIntakeSessionDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return this.runtime.submitSession(
      actor,
      sessionId,
      dto,
      this.requiredKey(key),
    );
  }
}
