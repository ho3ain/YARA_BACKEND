import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { GrantRelationshipConsentDto } from '../dto/relationship-consent.dto';
import { RelationshipConsentService } from '../services/relationship-consent.service';

@ApiTags('relationship-consents')
@ApiBearerAuth('bearer')
@Controller('relationship-consents')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient')
export class RelationshipConsentController {
  constructor(private readonly consents: RelationshipConsentService) {}

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.consents.get(id, actor.user_id);
  }

  @Put(':id')
  grant(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() actor: AuthenticatedUser,
    @Body(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    dto: GrantRelationshipConsentDto,
  ) {
    return this.consents.grant(id, actor.user_id, dto);
  }

  @Delete(':id')
  withdraw(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.consents.withdraw(id, actor.user_id);
  }
}
