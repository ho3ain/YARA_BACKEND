import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  ClinicalReviewDecisionDto,
  CreateQuestionDto,
} from '../dto/intake.dto';
import { IntakeGovernanceService } from '../services/intake-governance.service';

const ENTITY_TYPES = ['QUESTION', 'QUESTIONNAIRE', 'RULE', 'TOPIC'] as const;
type EntityParam = (typeof ENTITY_TYPES)[number];

function parseEntityType(raw: string): EntityParam {
  const upper = raw.toUpperCase();
  if (!ENTITY_TYPES.includes(upper as EntityParam)) {
    throw new BadRequestException(`INVALID_GOVERNANCE_ENTITY_TYPE:${raw}`);
  }
  return upper as EntityParam;
}

@ApiTags('clinical-review-intake')
@ApiBearerAuth('bearer')
@Controller('clinical-review/intake')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(
  UserRole.DOCTOR,
  UserRole.PHARMACIST,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
)
export class IntakeClinicalReviewController {
  constructor(private readonly governance: IntakeGovernanceService) {}

  @Get('queue')
  @Permissions('intake.clinical.review')
  @ApiOperation({
    summary:
      'List all submitted intake questions, forms, rules, and topics awaiting clinical review',
  })
  getQueue(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listClinicalReviewQueue(actor);
  }

  @Get('approved-questions')
  @Permissions('intake.clinical.review')
  @ApiOperation({
    summary:
      'List clinically approved and published Question Bank items available for provider review',
  })
  listApprovedQuestions(@AuthUser() actor: AuthenticatedUser) {
    return this.governance.listApprovedQuestions(actor);
  }

  @Post('proposals/questions')
  @Permissions('intake.clinical.review')
  @ApiOperation({
    summary:
      'Canonically verified doctor or pharmacist proposes a new draft question (cannot self-approve or publish)',
  })
  proposeQuestion(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateQuestionDto,
  ) {
    return this.governance.proposeQuestionByDoctor(actor, dto);
  }

  @Post(':entity_type/:id/start')
  @Permissions('intake.clinical.review')
  @ApiOperation({ summary: 'Claim a submitted item into CLINICAL_REVIEW' })
  startReview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('entity_type') entityType: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.governance.startClinicalReview(
      actor,
      parseEntityType(entityType),
      id,
    );
  }

  @Post(':entity_type/:id/decide')
  @Permissions('intake.clinical.approve')
  @ApiOperation({
    summary:
      'Record clinical review decision (APPROVE / CHANGES_REQUESTED / REJECT) with strict anti-self-approval',
  })
  decide(
    @AuthUser() actor: AuthenticatedUser,
    @Param('entity_type') entityType: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClinicalReviewDecisionDto,
  ) {
    return this.governance.decideClinicalReview(
      actor,
      parseEntityType(entityType),
      id,
      dto,
    );
  }
}
