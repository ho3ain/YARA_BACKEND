import { Controller, Post, Param, Body, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CreateItemDto } from '../dto/create-item.dto';
import { CreateItemService } from '../services/create-item.service';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('routine')
@ApiBearerAuth()
@Controller('blocks/:blockId/items')
@UseGuards(JwtAccessGuard, RolesGuard)
export class CreateItemController {
  constructor(private service: CreateItemService) {}

  @Post()
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Param('blockId') blockId: string,
    @Body() dto: CreateItemDto,
  ) {
    return this.service.execute(actor, blockId, dto);
  }
}
