import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { RoutineSchedulerService } from '../services/routine-scheduler.service';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('routine')
@ApiBearerAuth()
@Controller('routines/today')
@UseGuards(JwtAccessGuard, RolesGuard)
export class GetTodayRoutineController {
  constructor(private scheduler: RoutineSchedulerService) {}

  @Get()
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async getToday(@AuthUser() actor: AuthenticatedUser) {
    return this.scheduler.buildTodayTimeline(actor.user_id);
  }
}
