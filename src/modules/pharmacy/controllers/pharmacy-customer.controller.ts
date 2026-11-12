import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { PharmacyCustomerService } from '../services/pharmacyCustomer.service';
import { ListPharmacyCustomersQueryDto } from '../dto/pharmacy-customer-query.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-061 — «My customers» for the pharmacist workspace.
 *
 * Two independent gates, both server-side:
 *   1. membership — the service derives the pharmacy from the actor's
 *      ACTIVE pharmacy-organization membership (suspended → fail closed);
 *      there is no global patient listing and no client-supplied pharmacy_id.
 *   2. `pharmacy.customer.pii.read` — the identity (name) fields; seeded to
 *      the `pharmacist` role by migration 1794000000001.
 *
 * Every read is audited as `pharmacy.customer.view` (ids/counts/section
 * keys only — never names). The projection NEVER includes measurements,
 * symptoms, notes or diagnoses.
 */
@ApiTags('pharmacy')
@ApiBearerAuth()
@Controller('pharmacy/customers')
@UseGuards(
  JwtAuthGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles('pharmacist')
@Permissions('pharmacy.customer.pii.read')
export class PharmacyCustomerController {
  constructor(private readonly customers: PharmacyCustomerService) {}

  @Get()
  @ApiOperation({
    summary:
      'List THIS pharmacy’s customers (≥1 prescription here) with activity aggregates — membership-scoped, audited (pharmacy.customer.view)',
  })
  list(
    @AuthUser() actor: AuthenticatedUser,
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: ListPharmacyCustomersQueryDto,
  ) {
    return this.customers.listCustomers(actor.user_id, {
      page: query.page ?? 1,
      limit: query.limit ?? 50,
    });
  }

  @Get(':patientId')
  @ApiOperation({
    summary:
      'Customer detail: identity + THIS pharmacy’s prescriptions/refill activity — 404 for non-customers (no existence leak), audited',
  })
  get(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientId') patientId: string,
  ) {
    return this.customers.getCustomer(actor.user_id, patientId);
  }
}
