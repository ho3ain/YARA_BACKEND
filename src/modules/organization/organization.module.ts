import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../../entities/auth/user.entity';
import { Organization } from '../../entities/organization/organization.entity';
import { OrganizationMember } from '../../entities/organization/organization-member.entity';
import { OrganizationUnit } from '../../entities/organization/organization-unit.entity';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationModule } from '../notification/notification.module';
import { OrganizationController } from './controllers/organization.controller';
import { OrganizationService } from './services/organization.service';
import { OrganizationContextService } from './services/organization-context.service';

/**
 * OPS-012 — organization + membership foundation (`admin/organizations`).
 *
 * Exports OrganizationService so authorization paths (pharmacist context,
 * upcoming workspace modules) can resolve live memberships through it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Organization,
      OrganizationMember,
      OrganizationUnit,
      User,
    ]),
    AuditModule,
    AuthModule,
    NotificationModule,
  ],
  controllers: [OrganizationController],
  providers: [OrganizationService, OrganizationContextService],
  exports: [OrganizationService, OrganizationContextService],
})
export class OrganizationModule {}
