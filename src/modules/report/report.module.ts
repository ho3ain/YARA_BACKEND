import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { ReportController } from './controllers/report.controller';
import { ReportAccessService } from './services/report-access.service';

@Module({
  imports: [SecurityModule, AuthModule, UserProfileModule, AuditModule],
  controllers: [ReportController],
  providers: [ReportAccessService],
})
export class ReportModule {}
