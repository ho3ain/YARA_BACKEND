import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CreateConnectionRequestDto } from '../dto/create-connection-request.dto';
import { LookupConnectionRequestDto } from '../dto/lookup-connection-request.dto';
import {
  ConnectionRequestService,
  ResolvedActor,
} from '../services/connectionRequest.service';
import { ConnectionService } from '../services/connection.service';
import { ConnectionType, ConnectionTargetType } from '../enums/connection-type.enum';
import { Throttle } from '@nestjs/throttler';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/**
 * ConnectionRequestController — Generic Connection Request endpoints.
 *
 * Enabled types: CAREGIVER + DOCTOR (V1) and PHARMACY (Pharmacy Phase-1),
 * enforced in the DTO enum + service. PHARMACY accepts are membership-gated
 * (PharmacistContextService — the canonical OPS-012 scope path).
 */
@ApiBearerAuth('bearer')
@Controller('connection-requests')
@UseGuards(JwtAccessGuard)
export class ConnectionRequestController {
  constructor(
    private readonly requestService: ConnectionRequestService,
    private readonly connectionService: ConnectionService,
    private readonly pharmacistContext: PharmacistContextService,
  ) {}

  /**
   * Create a new ConnectionRequest.
   * Returns plaintext code + qr_ref (only on this endpoint).
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Req() req: any,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    dto: CreateConnectionRequestDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const actor = this.resolveActor(user, dto.connection_type, dto.target_type);
    return this.requestService.create(
      actor,
      dto.connection_type,
      dto.target_type,
      dto.requested_permissions,
    );
  }

  /**
   * Lookup a ConnectionRequest by code or qr_ref.
   * Rate-limited to prevent brute force.
   */
  @Get('lookup')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async lookup(
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    dto: LookupConnectionRequestDto,
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.requestService.lookup(
      { user_id: user.user_id, role: user.role },
      dto.code,
      dto.qr_ref,
    );
  }

  /**
   * Get a ConnectionRequest by ID.
   * Only the requester can view it.
   */
  @Get(':id')
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const request = await this.requestService.getById(id);
    if (request.requester_account_id !== user.user_id) {
      // Do not leak existence
      return {
        id: request.id,
        status: request.status,
      };
    }
    return {
      id: request.id,
      connection_type: request.connection_type,
      target_type: request.target_type,
      requested_permissions: request.requested_permissions,
      expires_at: request.expires_at.toISOString(),
      status: request.status,
      created_at: request.created_at.toISOString(),
    };
  }

  /**
   * Regenerate a ConnectionRequest.
   * Revokes old + creates new.
   */
  @Post(':id/regenerate')
  @HttpCode(HttpStatus.CREATED)
  async regenerate(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const existing = await this.requestService.getById(id);
    const actor = this.resolveActor(
      user,
      existing.connection_type,
      existing.target_type,
    );
    return this.requestService.regenerate(id, actor);
  }

  /**
   * Revoke a ConnectionRequest (requester only).
   */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    await this.requestService.revoke(id, user.user_id);
    return { message: 'Connection request revoked' };
  }

  /**
   * Accept a ConnectionRequest.
   * Creates the Connection.
   *
   * PHARMACY-type requests (Pharmacy Phase-1): the acceptor MUST be a
   * pharmacist with an ACTIVE pharmacy membership — resolved server-side via
   * the canonical PharmacistContextService path (fail closed with 403, the
   * same gate every other pharmacy surface uses). The membership pharmacy is
   * pinned onto the Connection row as the tenant-isolation anchor.
   *
   * All other types keep the V1 behavior unchanged.
   */
  @Post(':id/accept')
  @HttpCode(HttpStatus.CREATED)
  async accept(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const request = await this.requestService.getById(id);

    if (request.connection_type === ConnectionType.PHARMACY) {
      if (user.role !== 'pharmacist') {
        throw new ForbiddenException({
          message: 'Only a pharmacist can accept a pharmacy connection request',
          error_code: 'CONNECTION_PHARMACY_ROLE_REQUIRED',
        });
      }
      // Throws 403 (fail closed) when the pharmacist has no active membership.
      const { pharmacyId } =
        await this.pharmacistContext.getPharmacistWithPharmacy(user.user_id);

      return this.connectionService.acceptRequest({
        requestId: id,
        acceptorAccountId: user.user_id,
        acceptorPersonId: user.user_id, // V1 simplification (same as caregiver path)
        acceptorPersonType: 'pharmacist',
        // The permissions the patient actually requested (server-validated
        // against the PHARMACY vocabulary at create time).
        permissions: request.requested_permissions,
        pharmacyId,
      });
    }

    // For V1: acceptor is a Caregiver.
    // person_id resolution: minimal — we need a caregiver person id.
    // In V1 we accept without a separate Caregiver profile (use user_id as fallback).
    // This is a V1 simplification; V1.1+ will require Caregiver profile.
    return this.connectionService.acceptRequest({
      requestId: id,
      acceptorAccountId: user.user_id,
      acceptorPersonId: user.user_id, // V1: simplified
      acceptorPersonType: 'caregiver',
      // Persist the permissions the requester asked for (the old `[]` ignored
      // the request's own `requested_permissions` despite the comment saying
      // "Populated from request" — the create DTO already requires ≥1).
      permissions: request.requested_permissions,
    });
  }

  /**
   * Reject a ConnectionRequest.
   */
  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    await this.requestService.reject(id, user.user_id);
    return { message: 'Connection request rejected' };
  }

  /**
   * Helper: resolve the actor (account + person) for a connection request.
   * In V1, the requester is a Patient; the target_type is always patient.
   * For caregiver requests, the requester is a Patient who wants a Caregiver.
   * For V1 we use a simplified model: the requester.person_id is derived
   * from the patient profile linked to the user.
   */
  private resolveActor(
    user: AuthenticatedUser,
    _connectionType: ConnectionType,
    _targetType: ConnectionTargetType,
  ): ResolvedActor {
    // V1 simplification: in V1, only patients create connection requests.
    // The patient_id is resolved by the caller (service) when needed.
    // For V1, we use user_id as a fallback for person_id.
    return {
      account_id: user.user_id,
      person_id: user.user_id, // V1: simplified
      person_type: 'patient',
    };
  }
}
