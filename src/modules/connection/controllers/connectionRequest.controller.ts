import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CreateConnectionRequestDto } from '../dto/create-connection-request.dto';
import { LookupConnectionRequestDto } from '../dto/lookup-connection-request.dto';
import {
  ConnectionRequestService,
  ResolvedActor,
} from '../services/connectionRequest.service';
import { ConnectionService } from '../services/connection.service';
import { ConnectionType } from '../enums/connection-type.enum';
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
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregivers: Repository<Caregiver>,
    @InjectRepository(Doctor) private readonly doctors: Repository<Doctor>,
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
    const actor = await this.resolveActor(user, dto.connection_type);
    return this.requestService.create(
      actor,
      dto.connection_type,
      dto.target_type,
      dto.requested_permissions,
      dto.duration_days,
    );
  }

  /**
   * List all ConnectionRequests created by the authenticated user.
   */
  @Get()
  async listForUser(
    @AuthUser() user: AuthenticatedUser,
    @Query('status') status?: string,
  ) {
    const items = await this.requestService.listForUser(user.user_id, status);
    return {
      items,
      total: items.length,
    };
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
      throw new NotFoundException('Connection request not found');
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
    const actor = await this.resolveActor(user, existing.connection_type);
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
   * Update permissions on a pending ConnectionRequest (requester only).
   */
  @Patch(':id/permissions')
  async updatePermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('requested_permissions') requestedPermissions: string[],
    @AuthUser() user: AuthenticatedUser,
  ) {
    return this.requestService.updatePendingPermissions(
      id,
      user.user_id,
      requestedPermissions,
    );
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
  @UseGuards(ProfessionalAuthorityGuard)
  @HttpCode(HttpStatus.CREATED)
  async accept(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() user: AuthenticatedUser,
  ) {
    const request = await this.requestService.getById(id);

    if (request.connection_type === ConnectionType.PHARMACY) {
      if (user.role !== UserRole.PHARMACIST) {
        throw new ForbiddenException({
          message: 'Only a pharmacist can accept a pharmacy connection request',
          error_code: 'CONNECTION_PHARMACY_ROLE_REQUIRED',
        });
      }
      // Throws 403 (fail closed) when the pharmacist has no active membership.
      const { pharmacist, pharmacyId } =
        await this.pharmacistContext.getPharmacistWithPharmacy(user.user_id);

      return this.connectionService.acceptRequest({
        requestId: id,
        acceptorAccountId: user.user_id,
        acceptorPersonId: pharmacist.pharmacist_id,
        acceptorPersonType: 'pharmacist',
        // The permissions the patient actually requested (server-validated
        // against the PHARMACY vocabulary at create time).
        permissions: request.requested_permissions,
        pharmacyId,
      });
    }

    if (request.connection_type === ConnectionType.CAREGIVER) {
      if (
        user.role !== UserRole.CAREGIVER &&
        user.role !== UserRole.PATIENT
      ) {
        throw new ForbiddenException('Caregiver or Patient role required');
      }
      let profile = await this.caregivers.findOne({
        where: { user_id: user.user_id },
      });
      if (!profile) {
        const userPatient = await this.patients.findOne({
          where: { user_id: user.user_id },
        });
        profile = await this.caregivers.save(
          this.caregivers.create({
            user_id: user.user_id,
            first_name: userPatient?.first_name || '',
            last_name: userPatient?.last_name || '',
          }),
        );
      }
      return this.connectionService.acceptRequest({
        requestId: id,
        acceptorAccountId: user.user_id,
        acceptorPersonId: profile.caregiver_id,
        acceptorPersonType: 'caregiver',
        permissions: request.requested_permissions,
      });
    }
    if (request.connection_type === ConnectionType.DOCTOR) {
      if (user.role !== UserRole.DOCTOR)
        throw new ForbiddenException('Doctor role required');
      const profile = await this.doctors.findOne({
        where: { user_id: user.user_id },
      });
      if (!profile) throw new ForbiddenException('Doctor profile required');
      if (profile.verification_status !== 'APPROVED') {
        throw new ForbiddenException('PROFESSIONAL_VERIFICATION_REQUIRED');
      }
      return this.connectionService.acceptRequest({
        requestId: id,
        acceptorAccountId: user.user_id,
        acceptorPersonId: profile.doctor_id,
        acceptorPersonType: 'doctor',
        permissions: request.requested_permissions,
      });
    }
    throw new ForbiddenException('Unsupported connection type');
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
  private async resolveActor(
    user: AuthenticatedUser,
    connectionType: ConnectionType,
  ): Promise<ResolvedActor> {
    const patient = await this.patients.findOne({
      where: { user_id: user.user_id },
    });
    if (!patient) throw new ForbiddenException('Patient profile required');
    // Pharmacy's existing bridge intentionally uses patient user IDs; the
    // caregiver/doctor paths use patient profile IDs. Do not mix ID spaces.
    return {
      account_id: user.user_id,
      person_id:
        connectionType === ConnectionType.PHARMACY
          ? user.user_id
          : patient.patient_id,
      person_type: 'patient',
    };
  }
}
