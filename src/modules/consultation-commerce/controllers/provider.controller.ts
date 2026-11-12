import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SettlementService } from '../services/settlement.service';

@ApiTags('consultation-commerce-provider')
@ApiBearerAuth('bearer')
@Controller('consultation-commerce/provider')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(UserRole.PHARMACIST)
export class ConsultationProviderController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly settlement: SettlementService,
  ) {}

  @Get('earnings')
  async earnings(@AuthUser() actor: AuthenticatedUser) {
    return this.dataSource.transaction((manager) =>
      this.settlement.providerReport(manager, actor.user_id),
    );
  }

  @Get('settlements')
  async settlements(@AuthUser() actor: AuthenticatedUser) {
    return this.dataSource.transaction((manager) =>
      this.settlement.providerReport(manager, actor.user_id),
    );
  }
}
