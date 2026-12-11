import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Connection } from '../entities/connection.entity';
import { NotificationMuteDto } from '../dto/notification-mute.dto';
import { ConnectionType } from '../enums/connection-type.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ConnectionService } from '../services/connection.service';
import { ConnectionQueryDto } from '../dto/connection-query.dto';
import { UpdateConnectionPermissionsDto } from '../dto/update-connection-permissions.dto';
import { ExtendConnectionDto } from '../dto/extend-connection.dto';
import { UpdateConnectionCustomizationDto } from '../dto/update-connection-customization.dto';
import { EscalateConnectionDto } from '../dto/escalate-connection.dto';

/**
 * ConnectionController — Generic post-accept Connection management.
 */
@ApiBearerAuth('bearer')
@Controller('connections')
@UseGuards(JwtAccessGuard)
export class ConnectionController {
  constructor(
    private readonly connectionService: ConnectionService,
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
    @InjectRepository(Connection)
    private readonly connections: Repository<Connection>,
  ) {}

  private async actorIdentity(user: AuthenticatedUser, connectionId?: string) {
    const patient = await this.patients.findOne({
      where: { user_id: user.user_id },
    });
    const connection = connectionId
      ? await this.connections.findOne({ where: { id: connectionId } })
      : null;
    const personId = patient
      ? connection?.connection_type === ConnectionType.PHARMACY
        ? user.user_id
        : patient.patient_id
      : null;
    return {
      accountId: user.user_id,
      personId,
      pharmacyPersonId: patient ? user.user_id : null,
    };
  }

  /**
   * List connections visible to the actor.
   */
  @Get()
  async list(
    @Req() req: any,
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: ConnectionQueryDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const result = await this.connectionService.list(
      await this.actorIdentity(user),
      {
        type: query.type,
        status: query.status,
        page: query.page,
        limit: query.limit,
      },
    );
    return {
      items: result.items,
      page: result.page,
      limit: result.limit,
      total: result.total,
      total_pages: Math.ceil(result.total / result.limit),
    };
  }

  /**
   * Relationship activity history (spec §10.1) — lifecycle events of this
   * connection, visible only to a party of the relationship.
   */
  @Get(':id/activity')
  async getActivity(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('page') page: string | undefined,
    @Query('limit') limit: string | undefined,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const result = await this.connectionService.getActivity(
      id,
      await this.actorIdentity(user, id),
      {
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      },
    );
    return {
      items: result.items,
      page: result.page,
      limit: result.limit,
      total: result.total,
      total_pages: Math.ceil(result.total / result.limit),
    };
  }

  /**
   * Get a single connection.
   */
  /**
   * Silence/reactivate this relationship's lifecycle notifications for the
   * caller only (per-relationship level of the two-level settings).
   */
  @Put(':id/notification-mute')
  @HttpCode(HttpStatus.OK)
  async setNotificationMute(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NotificationMuteDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.setNotificationMute(
      id,
      await this.actorIdentity(user, id),
      dto.muted,
    );
  }

  @Get(':id')
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.getById(
      id,
      await this.actorIdentity(user, id),
    );
  }

  /**
   * Update connection permissions.
   * Only the data owner (target_person) can do this.
   */
  @Patch(':id/permissions')
  @HttpCode(HttpStatus.OK)
  async updatePermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    dto: UpdateConnectionPermissionsDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.updatePermissions(
      id,
      user.user_id,
      (await this.actorIdentity(user, id)).personId,
      dto.permissions,
    );
  }

  /** Extend the access window of a time-boxed connection (owner only). */
  @Post(':id/extend')
  @HttpCode(HttpStatus.OK)
  async extend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    dto: ExtendConnectionDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.extendAccess(
      id,
      user.user_id,
      (await this.actorIdentity(user, id)).personId,
      dto.duration_days,
    );
  }

  /**
   * Update connection alias and theme color.
   */
  @Patch(':id/customization')
  @HttpCode(HttpStatus.OK)
  async updateCustomization(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    dto: UpdateConnectionCustomizationDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.updateCustomization(
      id,
      user.user_id,
      (await this.actorIdentity(user, id)).personId,
      dto,
    );
  }

  /**
   * Dispatch an urgent AI Voice Call and SMS escalation alert to the companion.
   */
  @Post(':id/escalate')
  @HttpCode(HttpStatus.OK)
  async escalate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    dto: EscalateConnectionDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.escalateToCompanion(
      id,
      user.user_id,
      (await this.actorIdentity(user, id)).personId,
      dto,
    );
  }

  /**
   * Revoke a connection.
   */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    await this.connectionService.revoke(
      id,
      user.user_id,
      (await this.actorIdentity(user, id)).personId,
    );
    return { message: 'Connection revoked' };
  }
}
