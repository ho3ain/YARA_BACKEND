import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../../entities/auth/user.entity';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationModule } from '../notification/notification.module';
import { AdminUsersController } from './controllers/admin-users.controller';
import { AdminUsersService } from './services/admin-users.service';

/**
 * OPS-010 — staff account provisioning (`admin/users`).
 *
 * Depends on the audit module (every provisioning mutation is audited) and
 * the notification module (SYSTEM in-app welcome for the new staff account).
 * The invite email rides the global MAIL_TRANSPORT, so no extra imports.
 */
@Module({
  imports: [TypeOrmModule.forFeature([User]), AuditModule, AuthModule, NotificationModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersService],
  exports: [AdminUsersService],
})
export class AdminUsersModule {}
