import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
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
 * «اتصال‌های سلامت» (SET-008) + Health Liveness Check.
 */
@ApiTags('health')
@Controller('health')
export class HealthConnectionController {
  constructor(private readonly health: HealthConnectionService) {}

  @Get()
  @HttpCode(200)
  @ApiOperation({ summary: 'Basic API liveness and health probe' })
  healthProbe() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Get('connector')
  @UseGuards(JwtAccessGuard, RolesGuard)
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
  @UseGuards(JwtAccessGuard, RolesGuard)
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
      observation_count: row.observation_count,
      error_code: row.last_error_code,
      device_timezone: row.device_timezone,
    };
  }

  // Legacy collection route retained for the existing App/e2e contract.
  // The provider query parameter is optional for Health Connect, while the
  // path-based route remains available for Apple Health and explicit
  // multi-provider clients.
  @Post('observations')
  @UseGuards(JwtAccessGuard, HealthDataConsentGuard, RolesGuard)
  @HttpCode(200)
  @Roles(UserRole.PATIENT)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiQuery({
    name: 'provider',
    required: false,
    description: 'Defaults to health_connect for the legacy collection route.',
    schema: {
      type: 'string',
      enum: Object.values(HealthProvider),
      default: HealthProvider.HEALTH_CONNECT,
    },
  })
  @ApiOperation({ summary: 'Legacy health observation ingestion alias' })
  async ingestLegacy(
    @AuthUser() actor: AuthenticatedUser,
    @Query('provider') provider: HealthProvider | undefined,
    @Body() dto: IngestHealthObservationsDto,
  ) {
    const selectedProvider = provider ?? HealthProvider.HEALTH_CONNECT;
    if (!Object.values(HealthProvider).includes(selectedProvider)) {
      throw new BadRequestException('INVALID_HEALTH_PROVIDER');
    }
    return this.ingest(actor, selectedProvider, dto);
  }

  @Post('observations/:provider')
  @UseGuards(JwtAccessGuard, HealthDataConsentGuard, RolesGuard)
  @HttpCode(200)
  @Roles(UserRole.PATIENT)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiParam({
    name: 'provider',
    enum: Object.values(HealthProvider),
    description: 'Health provider whose observations are being appended',
  })
  @ApiOperation({
    summary: 'Append newly observed health points',
    description:
      'Requires active HEALTH_DATA consent. Client must deduplicate points on native_id before sending; server enforces idempotency.',
  })
  async ingest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('provider', new ParseEnumPipe(HealthProvider)) provider: HealthProvider,
    @Body() dto: IngestHealthObservationsDto,
  ) {
    return this.health.ingest(actor.user_id, provider, dto);
  }

  @Get('observations')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Read time-series observations within a window',
  })
  async readWindow(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: HealthSyncWindowDto,
  ) {
    return this.health.list(actor.user_id, {
      dataTypes: query.types,
      since: query.since,
      limit: query.limit,
    });
  }

  // Backwards-compatible alias for the App's existing connector client.
  // The canonical route remains /health/provider/:provider.
  @Delete('connector/:provider')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiParam({
    name: 'provider',
    enum: Object.values(HealthProvider),
    description: 'Health provider to disconnect',
  })
  @ApiOperation({ summary: 'Legacy alias for disconnecting a health provider' })
  async disconnectConnectorAlias(
    @AuthUser() actor: AuthenticatedUser,
    @Param('provider', new ParseEnumPipe(HealthProvider)) provider: HealthProvider,
  ) {
    return this.disconnect(actor, provider);
  }

  @Delete('provider/:provider')
  @UseGuards(JwtAccessGuard, RolesGuard)
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiParam({
    name: 'provider',
    enum: Object.values(HealthProvider),
    description: 'Health provider to disconnect',
  })
  @ApiOperation({
    summary: 'Disconnect provider and purge ingested points (SET-010)',
    description:
      'Permanent deletion of external points; manual clinical entries elsewhere in Salamat are untouched.',
  })
  async disconnect(
    @AuthUser() actor: AuthenticatedUser,
    @Param('provider', new ParseEnumPipe(HealthProvider)) provider: HealthProvider,
  ) {
    return this.health.disconnect(actor.user_id, provider);
  }
}
