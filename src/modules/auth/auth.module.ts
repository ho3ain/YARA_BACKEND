import { SecurityModule } from '../security/security.module';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { JwtAccessGuard } from './guards/jwt-access.guard';
import { OptionalJwtAccessGuard } from './guards/optional-jwt-access.guard';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { UserDeviceController } from './controllers/user-device.controller';
import { UserDeviceService } from './services/user-device.service';
import { UserSettingsService } from './services/userSettings.service';
import { UserSettingsController } from './controllers/user-settings.controller';
import { User } from '../../entities/auth/user.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { Permission } from '../../entities/auth/permission.entity';
import { RolePermission } from '../../entities/auth/role-permission.entity';
import { UserSession } from '../../entities/auth/user-session.entity';
import { UserDevice } from '../../entities/auth/user-device.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { JwtAccessStrategy } from './strategies/jwt-access.strategy';
import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { JwtRefreshStrategy } from './strategies/jwt-refresh.strategy';
import { RolesGuard } from './guards/roles.guard';
import { PermissionsService } from './services/permissions.service';
import { PermissionGuard } from './guards/permission.guard';
import { PanelAccessGuard } from './guards/panel-access.guard';

@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      User,
      Doctor,
      UserSession,
      UserVerificationToken,
      UserDevice,
      Permission,
      RolePermission,
      // Q5: the access-token strategy records suspended-account denials at
      // the guard boundary (AuditModule imports AuthModule, so the strategy
      // uses the repository directly instead of AuditService).
      MedicalAuditLog,
    ]),
    JwtModule.registerAsync({
      imports: [SecurityModule, ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          expiresIn: '15m',
        },
      }),
    }),
  ],
  controllers: [AuthController, UserDeviceController, UserSettingsController],
  providers: [
    AuthService,
    PermissionsService,
    JwtAccessStrategy,
    JwtRefreshStrategy,
    RolesGuard,
    PermissionGuard,
    JwtAccessGuard,
    OptionalJwtAccessGuard,
    PanelAccessGuard,
    UserDeviceService,
    UserSettingsService,
  ],
  exports: [
    AuthService,
    PermissionsService,
    RolesGuard,
    PermissionGuard,
    // Exported because a module may compose the access guard into its own guard
    // (account-data's install-or-jwt guard injects it). Guards used through
    // @UseGuards resolve lazily; a guard injected into a provider resolves at boot,
    // so an unexported JwtAccessGuard makes the whole application fail to start.
    JwtAccessGuard,
    OptionalJwtAccessGuard,
    PanelAccessGuard,
    UserDeviceService,
    UserSettingsService,
  ],
})
export class AuthModule {}
