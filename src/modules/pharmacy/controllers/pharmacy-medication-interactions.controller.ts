import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Controller,
  Get,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { PharmacyConnectionQueryService } from '../../connection/services/pharmacyConnectionQuery.service';
import { DrugInteractionService } from '../../medication/services/drugInteraction.service';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/**
 * Pharmacy Phase-2 — connection-gated interaction pre-check for the
 * Create Prescription flow (task §21/§22).
 *
 * This is NOT a second interaction engine: it delegates to the ONE existing
 * DrugInteractionService (`drug_interactions` table, the same engine behind
 * GET /medication/my/interactions/:id used by the Patient App). What it adds
 * is pharmacy-side AUTHORIZATION, which the patient-scoped endpoint cannot
 * provide: the patient must be reachable through an ACTIVE `pharmacy`
 * connection to the actor's membership pharmacy (Phase-1 architecture) —
 * otherwise the same uniform 404 as prescription creation (existence
 * hiding; a pharmacist can never probe arbitrary patients' medications).
 *
 * Semantics of the check (inherited from the engine, stated honestly):
 * the candidate medication is matched against the patient's ACTIVE
 * medications — it is a real check with real severities, or an empty list
 * when nothing matched. The response never claims more than the engine
 * knows; the panel renders an empty result as "no interaction identified",
 * not as "safe".
 */
@ApiTags('pharmacy')
@ApiBearerAuth()
@Controller('pharmacy/medication-interactions')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
export class PharmacyMedicationInteractionsController {
  constructor(
    private readonly pharmacistContext: PharmacistContextService,
    private readonly connectionQuery: PharmacyConnectionQueryService,
    private readonly interactions: DrugInteractionService,
  ) {}

  @Get()
  @Roles(UserRole.PHARMACIST)
  @ApiOkResponse({
    description:
      'Interaction rows (possibly empty) between the candidate medication and the connected patient’s active medications.',
  })
  async check(
    @AuthUser() actor: AuthenticatedUser,
    @Query('patient_id', ParseUUIDPipe) patientId: string,
    @Query('medication_id', ParseUUIDPipe) medicationId: string,
  ) {
    // Membership scope is server-derived (fail closed) — never from input.
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(actor.user_id);

    // Connection gate: 404 PATIENT_NOT_CONNECTABLE unless this pharmacy
    // holds an ACTIVE pharmacy connection to this patient.
    const { patient_ref } = await this.connectionQuery.assertConnectedPatient(
      pharmacyId,
      patientId,
    );

    const rows = await this.interactions.checkInteractionsForNewMedication(
      patientId,
      medicationId,
    );

    return {
      state: 'ok' as const,
      patient_ref,
      medication_id: medicationId,
      interactions: rows.map((r) => ({
        id: r.id,
        severity: r.severity,
        description: r.description ?? null,
        medication_a_id: r.medication_a_id,
        medication_b_id: r.medication_b_id,
        medication_a_name: r.medication_a?.name ?? null,
        medication_b_name: r.medication_b?.name ?? null,
      })),
    };
  }
}
