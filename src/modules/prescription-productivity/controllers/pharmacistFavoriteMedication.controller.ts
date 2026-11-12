import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import {
  FavoriteMedicationRow,
  FavoriteMedicationService,
} from '../services/favoriteMedication.service';
import { AddFavoriteMedicationDto } from '../dto/add-favorite-medication.dto';

/**
 * Pharmacist favorite medications — QUICK PRESCRIPTION (P1, §19).
 *
 * A private, explicitly curated shortcut list. It is never presented as a
 * recommendation and is never derived from patient data (§2.1). Ownership is
 * enforced on every query, so one pharmacist cannot read or write another's
 * favorites (§38, §39).
 */
@ApiTags('prescription')
@ApiBearerAuth('bearer')
@Controller('pharmacist/favorite-medications')
@UseGuards(JwtAuthGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('pharmacist')
export class PharmacistFavoriteMedicationController {
  constructor(private readonly favorites: FavoriteMedicationService) {}

  @Get()
  @ApiOperation({
    summary: "List the acting pharmacist's favorite medications",
  })
  list(@AuthUser() actor: AuthenticatedUser): Promise<FavoriteMedicationRow[]> {
    return this.favorites.list(actor.user_id);
  }

  @Post()
  @ApiOperation({ summary: 'Add a medication to favorites (idempotent)' })
  add(
    @AuthUser() actor: AuthenticatedUser,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: AddFavoriteMedicationDto,
  ): Promise<FavoriteMedicationRow> {
    return this.favorites.add(actor.user_id, dto);
  }

  @Delete(':medicationId')
  @ApiOperation({ summary: 'Remove a medication from favorites' })
  remove(
    @AuthUser() actor: AuthenticatedUser,
    @Param('medicationId', ParseUUIDPipe) medicationId: string,
  ): Promise<{ medication_id: string; removed: true }> {
    return this.favorites.remove(actor.user_id, medicationId);
  }
}
