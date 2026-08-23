import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config'; // Import ConfigService

import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { User } from '../../entities/auth/user.entity';
import { UserSession } from '../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { JwtAccessStrategy } from './strategies/jwt-access.strategy';
import { JwtRefreshStrategy } from './strategies/jwt-refresh.strategy';
import { RolesGuard } from './guards/roles.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserSession, UserVerificationToken]),
    // Use JwtModule.registerAsync for dynamic configuration based on environment variables
    JwtModule.registerAsync({
      imports: [ConfigModule], // Import ConfigModule to use ConfigService
      inject: [ConfigService], // Inject ConfigService
      useFactory: (configService: ConfigService) => ({
        // Use getters from ConfigService to safely retrieve secrets
        secret: configService.get<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          expiresIn: '15m', // Default expiration, can be overridden in AuthService if needed
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAccessStrategy, JwtRefreshStrategy, RolesGuard],
  exports: [AuthService, RolesGuard],
})
export class AuthModule {}
