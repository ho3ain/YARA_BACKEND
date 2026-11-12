import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../../entities/auth/user.entity';
import { Pharmacy } from '../../entities/pharmacy/pharmacy.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { Prescription } from '../../entities/prescription/prescription.entity';
import { ChatConversation } from '../../entities/communication/chat-conversation.entity';
import { NotificationAttempt } from '../../entities/notification/notification-attempt.entity';
import { AuthModule } from '../auth/auth.module';
import { Connection } from '../connection/entities/connection.entity';
import { ContentArticle } from '../content/entities/content-article.entity';
import { ContentInteraction } from '../content/entities/content-interaction.entity';
import { AdminOverviewController } from './controllers/admin-overview.controller';
import { AdminOverviewService } from './services/admin-overview.service';
import { AdminOverviewTrendService } from './services/admin-overview-trend.service';
import { AdminOverviewHealthService } from './services/admin-overview-health.service';

/**
 * OPS-030 — data-backed admin overview (`GET /admin/overview`) and the
 * dashboard-upgrade siblings (`/admin/overview/trend`, `/admin/overview/health`).
 * Read-only aggregates over existing repositories; no new table.
 * AuthModule supplies the shared PermissionGuard dependencies.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      ContentArticle,
      ContentInteraction,
      RefillRequest,
      Prescription,
      Pharmacy,
      Doctor,
      ChatConversation,
      Connection,
      NotificationAttempt,
    ]),
    AuthModule,
  ],
  controllers: [AdminOverviewController],
  providers: [
    AdminOverviewService,
    AdminOverviewTrendService,
    AdminOverviewHealthService,
  ],
})
export class AdminOverviewModule {}
