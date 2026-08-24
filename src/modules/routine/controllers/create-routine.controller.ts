import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CreateRoutineService } from '../services/create-routine.service';
import { CreateRoutineDto } from '../dto/create-routine.dto';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('routine')
@ApiBearerAuth()
@Controller('routines')
@UseGuards(JwtAccessGuard, RolesGuard)
export class CreateRoutineController {
  constructor(private service: CreateRoutineService) {}

  @Post()
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateRoutineDto,
  ) {
    return this.service.execute(actor, dto);
  }
}
