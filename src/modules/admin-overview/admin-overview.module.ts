import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from '../../entities/auth/user.entity';
import { Pharmacy } from '../../entities/pharmacy/pharmacy.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { AuthModule } from '../auth/auth.module';
import { ContentArticle } from '../content/entities/content-article.entity';
import { AdminOverviewController } from './controllers/admin-overview.controller';
import { AdminOverviewService } from './services/admin-overview.service';

/**
 * OPS-030 — data-backed admin overview (`GET /admin/overview`).
 * Read-only aggregates over existing repositories; no new table.
 * AuthModule supplies the shared PermissionGuard dependencies.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([User, ContentArticle, RefillRequest, Pharmacy, Doctor]),
    AuthModule,
  ],
  controllers: [AdminOverviewController],
  providers: [AdminOverviewService],
})
export class AdminOverviewModule {}
