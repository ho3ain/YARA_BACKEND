import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { CaseConsentGuard } from '../guards/case-consent.guard';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCaseService } from '../services/case.service';
import { CaseConversationService } from '../services/conversation.service';
import { CaseAttachmentService } from '../services/attachment.service';
import { CasePaymentService } from '../services/payment.service';
import { ListCasesQueryDto, PaginationDto } from '../dto/pagination.dto';
import {
  AttachmentDto,
  CancelCaseDto,
  CreateCaseDto,
  FeedbackDto,
  GrantConsentDto,
  MessageDto,
  PaymentVerifyDto,
  UpdateCaseDto,
} from '../dto/case.dto';
import {
  attachmentResponse,
  caseResponse,
  consentResponse,
  feedbackResponse,
  messageResponse,
  paymentResponse,
} from '../services/response.mapper';
import { parseIdempotencyKey } from '../services/helpers';

/** Patient APIs. Object-level authorization is enforced inside every service. */
@ApiTags('service-cases')
@ApiBearerAuth('bearer')
@Controller('service-cases')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(UserRole.PATIENT, UserRole.CAREGIVER)
export class ServiceCasesController {
  constructor(
    private readonly cases: ServiceCaseService,
    private readonly conversation: CaseConversationService,
    private readonly attachments: CaseAttachmentService,
    private readonly payments: CasePaymentService,
  ) {}

  private optionalKey(value?: string): string | undefined {
    if (value === undefined) return undefined;
    return parseIdempotencyKey(value);
  }

  private requiredKey(value?: string): string {
    if (value === undefined) {
      throw new BadRequestException('Idempotency-Key is required');
    }
    return parseIdempotencyKey(value);
  }

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateCaseDto,
    @Headers('Idempotency-Key') key?: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    const row = await this.cases.createDraft(
      actor,
      dto,
      this.optionalKey(key),
      correlationId,
    );
    return caseResponse(row);
  }

  @Patch(':id')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCaseDto,
  ) {
    return caseResponse(await this.cases.updateDraft(id, actor, dto));
  }

  @Get()
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ListCasesQueryDto,
  ) {
    return this.cases.list(actor, query.page, query.limit, query.status);
  }

  @Get(':id')
  async detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cases.detail(id, actor);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async submit(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cases.submit(id, actor);
  }

  @Get(':id/assignment')
  async assignmentStatus(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cases.assignmentStatus(id, actor);
  }

  @Get(':id/refund-status')
  async refundStatus(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationDto,
  ) {
    return this.cases.refundStatus(id, actor, query.page, query.limit);
  }

  @Get(':id/timeline')
  async timeline(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationDto,
  ) {
    return this.cases.timeline(id, actor, query.page, query.limit);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async cancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelCaseDto,
  ) {
    return caseResponse(await this.cases.cancel(id, actor, dto));
  }

  @Post(':id/complete')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async complete(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return caseResponse(await this.conversation.complete(id, actor));
  }

  @Post(':id/feedback')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async feedback(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FeedbackDto,
  ) {
    return feedbackResponse(await this.cases.feedback(id, actor, dto));
  }

  @Post(':id/consents')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async grantConsent(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GrantConsentDto,
  ) {
    return consentResponse(await this.cases.grantConsent(id, actor, dto));
  }

  @Delete(':id/consents/:consentId')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async revokeConsent(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('consentId', ParseUUIDPipe) consentId: string,
  ) {
    return consentResponse(
      await this.cases.revokeConsent(id, consentId, actor),
    );
  }

  @Get(':id/messages')
  async messages(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationDto,
  ) {
    return this.conversation.listMessages(id, actor, query.page, query.limit);
  }

  @Post(':id/messages')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async sendMessage(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MessageDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return messageResponse(
      await this.conversation.sendText(
        id,
        actor,
        dto.content,
        this.optionalKey(key),
      ),
    );
  }

  @Post(':id/follow-ups/replies')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async patientReply(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MessageDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return messageResponse(
      await this.conversation.patientReply(
        id,
        actor,
        dto.content,
        this.optionalKey(key),
      ),
    );
  }

  @Get(':id/attachments')
  async listAttachments(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return (await this.attachments.listForCase(id, actor)).map(
      attachmentResponse,
    );
  }

  @Post(':id/attachments')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async upload(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachmentDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return attachmentResponse(
      await this.attachments.upload(id, actor, {
        declaredMimeType: dto.declaredMimeType,
        fileName: dto.fileName,
        contentBase64: dto.contentBase64,
        idempotencyKey: this.optionalKey(key),
        intakeSessionId: dto.intakeSessionId,
        questionId: dto.questionId,
        documentType: dto.documentType,
      }),
    );
  }

  @Get(':id/attachments/:attachmentId')
  async signedUrl(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.attachments.signedUrl(id, attachmentId, actor);
  }

  @Get(':id/attachments/:attachmentId/content')
  async download(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    if (!token) throw new BadRequestException('ATTACHMENT_TOKEN_REQUIRED');
    const file = await this.attachments.download(
      id,
      attachmentId,
      actor,
      token,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.bytes);
  }

  @Get(':id/payment')
  async paymentStatus(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const payment = await this.payments.status(id, actor);
    return payment ? paymentResponse(payment) : { status: 'not_initiated' };
  }

  @Post(':id/payment')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async initiatePayment(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return paymentResponse(
      await this.payments.initiate(id, actor, this.requiredKey(key)),
    );
  }

  @Post(':id/payment/verify')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async verifyPayment(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentVerifyDto,
  ) {
    const result = await this.payments.verify(id, actor, {
      paymentReference: dto.paymentReference,
      authority: dto.authority,
      status: dto.status,
      signature: dto.signature,
      gatewayTimestamp: dto.gatewayTimestamp,
    });
    return {
      payment: paymentResponse(result.payment),
      case_status: result.caseStatus,
    };
  }
}
