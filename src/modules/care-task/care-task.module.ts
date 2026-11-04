import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { SecurityModule } from '../security/security.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { CareTask } from './entities/care-task.entity';
import { CareTaskController } from './controllers/care-task.controller';
import { CareTaskService } from './services/care-task.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([CareTask]),
    AuditModule,
    SecurityModule,
    UserProfileModule, // for PatientAccessService
  ],
  controllers: [CareTaskController],
  providers: [CareTaskService],
  exports: [CareTaskService],
})
export class CareTaskModule {}
