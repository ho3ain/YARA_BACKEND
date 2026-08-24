import { Controller, Post, Param, Body, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CreateBlockDto } from '../dto/create-block.dto';
import { CreateBlockService } from '../services/create-block.service';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('routine')
@ApiBearerAuth()
@Controller('routines/:routineId/blocks')
@UseGuards(JwtAccessGuard, RolesGuard)
export class CreateBlockController {
  constructor(private service: CreateBlockService) {}

  @Post()
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Param('routineId') routineId: string,
    @Body() dto: CreateBlockDto,
  ) {
    return this.service.execute(actor, routineId, dto);
  }
}
