import {
  BadRequestException,
  Body,
  Headers,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { CareTaskService } from '../services/care-task.service';
import { CreateCareTaskDto } from '../dto/create-care-task.dto';
import { UpdateCareTaskDto } from '../dto/update-care-task.dto';
import { ListCareTasksQueryDto } from '../dto/list-care-tasks-query.dto';
import { CareTaskResponseDto } from '../dto/care-task-response.dto';
import {
  AssignCareTaskDto,
  CompleteCareTaskDto,
  ConfirmCareTaskDto,
} from '../dto/care-task-action.dto';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

@ApiTags('care-tasks')
@Controller('care-tasks')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class CareTaskController {
  constructor(private readonly service: CareTaskService) {}

  private validateIdempotencyKey(key?: string): string | undefined {
    if (key !== undefined && (key.length > 255 || !key.trim())) {
      throw new BadRequestException('Invalid idempotency key');
    }
    return key;
  }

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional create retry key; replay requires current authorization.',
  })
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateCareTaskDto,
    @Headers('Idempotency-Key') headerKey?: string,
  ): Promise<CareTaskResponseDto> {
    const checkedHeader = this.validateIdempotencyKey(headerKey);
    const checkedBody = this.validateIdempotencyKey(dto.idempotencyKey);
    if (
      checkedHeader !== undefined &&
      checkedBody !== undefined &&
      checkedBody !== checkedHeader
    ) {
      throw new BadRequestException('Conflicting idempotency keys');
    }
    return this.service.createTask(actor, {
      ...dto,
      idempotencyKey: checkedHeader ?? checkedBody,
    });
  }

  @Get()
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ListCareTasksQueryDto,
  ): Promise<{ items: CareTaskResponseDto[]; total: number }> {
    if (
      query.patient_id === 'undefined' ||
      query.patient_id === ':value' ||
      query.patient_id === ''
    ) {
      delete query.patient_id;
    }
    return this.service.listTasks(actor, query);
  }

  @Get(':id')
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async getOne(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.getTask(actor, id);
  }

  @Put(':id')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional actor/operation-scoped retry key; current authorization is checked before replay.',
  })
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareTaskDto,
    @Headers('Idempotency-Key') headerKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.updateTask(
      actor,
      id,
      dto,
      this.validateIdempotencyKey(headerKey),
    );
  }

  @Post(':id/assign')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional actor/operation-scoped retry key; current authorization is checked before replay.',
  })
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async assign(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignCareTaskDto,
    @Headers('Idempotency-Key') headerKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.assignTask(
      actor,
      id,
      body.assigned_to_user_id,
      this.validateIdempotencyKey(headerKey),
    );
  }

  @Post(':id/complete')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional actor/operation-scoped retry key; current authorization is checked before replay.',
  })
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async complete(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CompleteCareTaskDto,
    @Headers('Idempotency-Key') headerKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.completeTask(
      actor,
      id,
      body.patient_confirmed,
      this.validateIdempotencyKey(headerKey),
    );
  }

  @Post(':id/cancel')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional actor/operation-scoped retry key; current authorization is checked before replay.',
  })
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async cancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('Idempotency-Key') headerKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.cancelTask(
      actor,
      id,
      this.validateIdempotencyKey(headerKey),
    );
  }

  @Post(':id/confirm')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional actor/operation-scoped retry key; current authorization is checked before replay.',
  })
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async patientConfirm(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmCareTaskDto,
    @Headers('Idempotency-Key') headerKey?: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.patientConfirm(
      actor,
      id,
      body.confirmed,
      this.validateIdempotencyKey(headerKey),
    );
  }
}
