import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { NotificationModule } from '../notification/notification.module';
import { CareHandover } from './entities/care-handover.entity';
import { CareHandoverController } from './controllers/care-handover.controller';
import { CareHandoverService } from './services/care-handover.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([CareHandover]),
    AuditModule,
    UserProfileModule, // for PatientAccessService
    NotificationModule, // lifecycle notifications (acyclic)
  ],
  controllers: [CareHandoverController],
  providers: [CareHandoverService],
  exports: [CareHandoverService],
})
export class CareHandoverModule {}
