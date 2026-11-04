import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { GetRoutineService } from '../services/get-routine.service';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

@ApiTags('routine')
@ApiBearerAuth()
@Controller('routines')
@UseGuards(JwtAccessGuard, RolesGuard)
export class GetRoutineController {
  constructor(private service: GetRoutineService) {}

  @Get(':id')
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async get(
    @AuthUser() actor: AuthenticatedUser,
    // A non-UUID id must be a 400, not a Postgres cast error surfacing as 500.
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.execute(actor, id);
  }
}
