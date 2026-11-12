import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { HealthDataConsentGuard } from '../../consents/guards/health-data-consent.guard';
import {
  HealthSyncWindowDto,
  IngestHealthObservationsDto,
  UpdateHealthConnectorDto,
} from '../dto/health-connection.dto';
import { HealthProvider } from '../health-provider.enum';
import { HealthConnectionService } from '../services/healthConnection.service';

/**
 * «اتصال‌های سلامت» (SET-008).
 *
 * Note the asymmetry, which is deliberate: reading the account's state is
 * ordinary authenticated access, while *writing* health data additionally needs
 * the HEALTH_DATA consent. So the connector card can always show the truth
 * («به این نسخهٔ برنامه وصل نیست»), and the sync path closes the moment the user
 * withdraws consent, without the client being trusted to stop on its own.
 */
@ApiTags('health')
@Controller('health')
@UseGuards(JwtAccessGuard, RolesGuard)
export class HealthConnectionController {
  constructor(private readonly health: HealthConnectionService) {}

  @Get('connector')
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Connector state for every provider this app supports',
  })
  async status(@AuthUser() actor: AuthenticatedUser) {
    return this.health.status(actor.user_id);
  }

  @Patch('connector')
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Record what the device observed (permission, sync, error)',
    description:
      'The client is the only component that can read the OS permission state; this endpoint stores that report and never invents one.',
  })
  async patch(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateHealthConnectorDto,
  ) {
    const row = await this.health.upsertState(actor.user_id, dto);
    return {
      provider: row.provider,
      status: row.status,
      requested_types: row.requested_types,
      granted_types: row.granted_types,
      last_sync_at: row.last_sync_at ? row.last_sync_at.toISOString() : null,
    };
  }

  @Post('observations')
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @UseGuards(HealthDataConsentGuard)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Ingest device-reported samples (idempotent per native id)',
  })
  async ingest(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: IngestHealthObservationsDto,
    @Query('provider') provider: HealthProvider,
  ) {
    return this.health.ingest(
      actor.user_id,
      provider ?? HealthProvider.HEALTH_CONNECT,
      dto,
    );
  }

  @Get('observations')
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Read back the synced samples for this account' })
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: HealthSyncWindowDto,
  ) {
    return this.health.list(actor.user_id, {
      since: query.since,
      limit: query.limit,
      dataTypes: query.types,
    });
  }

  @Delete('connector/:provider')
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Disconnect a provider and delete the samples it synced',
  })
  async disconnect(
    @AuthUser() actor: AuthenticatedUser,
    @Param('provider') provider: HealthProvider,
  ) {
    if (!Object.values(HealthProvider).includes(provider)) {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        supported: Object.values(HealthProvider),
      });
    }
    return this.health.disconnect(actor.user_id, provider);
  }
}
