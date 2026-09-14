import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ChatConversation } from '../../entities/communication/chat-conversation.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { AuthModule } from '../auth/auth.module';
import { ContentInteraction } from '../content/entities/content-interaction.entity';
import { AdminAnalyticsController } from './controllers/admin-analytics.controller';
import { AdminAnalyticsService } from './services/admin-analytics.service';

/**
 * OPS-102 — operations analytics (`GET /admin/analytics/summary`).
 * Read-only GROUP BY aggregates over EXISTING repositories; no new table,
 * no new entity, no parallel analytics store.
 * AuthModule supplies the shared PermissionGuard dependencies.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ChatConversation,
      RefillRequest,
      ContentInteraction,
    ]),
    AuthModule,
  ],
  controllers: [AdminAnalyticsController],
  providers: [AdminAnalyticsService],
})
export class AdminAnalyticsModule {}
