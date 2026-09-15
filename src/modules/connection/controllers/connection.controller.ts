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
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ConnectionService } from '../services/connection.service';
import { ConnectionQueryDto } from '../dto/connection-query.dto';
import { UpdateConnectionPermissionsDto } from '../dto/update-connection-permissions.dto';

/**
 * ConnectionController — Generic post-accept Connection management.
 */
@ApiBearerAuth('bearer')
@Controller('connections')
@UseGuards(JwtAccessGuard)
export class ConnectionController {
  constructor(private readonly connectionService: ConnectionService) {}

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
      { accountId: user.user_id, personId: user.user_id }, // V1 simplified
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
   * Get a single connection.
   */
  @Get(':id')
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.connectionService.getById(id, {
      accountId: user.user_id,
      personId: user.user_id,
    });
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
      user.user_id, // V1 simplified
      dto.permissions,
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
    await this.connectionService.revoke(id, user.user_id, user.user_id);
    return { message: 'Connection revoked' };
  }
}
