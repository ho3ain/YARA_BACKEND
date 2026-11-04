import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { CareTask } from './entities/care-task.entity';
import { CareTaskController } from './controllers/care-task.controller';
import { CareTaskService } from './services/care-task.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([CareTask]),
    AuditModule,
    SecurityModule,
    UserProfileModule, // for PatientAccessService
    NotificationModule, // spec §10.2 lifecycle notifications (acyclic)
  ],
  controllers: [CareTaskController],
  providers: [CareTaskService],
  exports: [CareTaskService],
})
export class CareTaskModule {}
