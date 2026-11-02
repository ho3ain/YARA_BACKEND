import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Delete,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import {
  CareTaskService,
} from '../services/care-task.service';
import {
  CreateCareTaskDto,
} from '../dto/create-care-task.dto';
import {
  UpdateCareTaskDto,
} from '../dto/update-care-task.dto';
import {
  ListCareTasksQueryDto,
} from '../dto/list-care-tasks-query.dto';
import { CareTaskResponseDto } from '../dto/care-task-response.dto';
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

  @Post()
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateCareTaskDto,
  ): Promise<CareTaskResponseDto> {
    return this.service.createTask(actor, dto);
  }

  @Get()
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: ListCareTasksQueryDto,
  ): Promise<{ items: CareTaskResponseDto[]; total: number }> {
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
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareTaskDto,
  ): Promise<CareTaskResponseDto> {
    return this.service.updateTask(actor, id, dto);
  }

  @Post(':id/assign')
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async assign(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { assigned_to_user_id: string },
  ): Promise<CareTaskResponseDto> {
    return this.service.assignTask(actor, id, body.assigned_to_user_id);
  }

  @Post(':id/complete')
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async complete(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { patient_confirmed?: boolean },
  ): Promise<CareTaskResponseDto> {
    return this.service.completeTask(actor, id, body.patient_confirmed);
  }

  @Post(':id/cancel')
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async cancel(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CareTaskResponseDto> {
    return this.service.cancelTask(actor, id);
  }

  @Post(':id/confirm')
  @Roles('patient', 'caregiver', 'doctor', 'admin')
  async patientConfirm(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { confirmed: boolean },
  ): Promise<CareTaskResponseDto> {
    return this.service.patientConfirm(actor, id, body.confirmed);
  }
}
