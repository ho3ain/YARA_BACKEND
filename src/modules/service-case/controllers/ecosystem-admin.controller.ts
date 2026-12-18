import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { EcosystemAdminService } from '../services/ecosystem-admin.service';
import {
  LinkServiceInterventionDto,
  LinkServiceTopicDto,
  UpsertInterventionDto,
  UpsertServiceDeliveryModeDto,
} from '../dto/ecosystem-admin.dto';

@ApiTags('service-ecosystem-admin')
@ApiBearerAuth('bearer')
@Controller('service-ecosystem')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
export class ServiceEcosystemAdminController {
  constructor(private readonly ecosystemAdmin: EcosystemAdminService) {}

  @Get('interventions')
  @ApiOperation({ summary: 'List all master clinical interventions' })
  async listInterventions() {
    return this.ecosystemAdmin.listInterventions();
  }

  @Post('interventions')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('service.catalog.manage')
  @ApiOperation({ summary: 'Admin create or update clinical intervention' })
  async upsertIntervention(@Body() dto: UpsertInterventionDto) {
    return this.ecosystemAdmin.upsertIntervention(dto);
  }

  @Get('services/:id/interventions')
  @ApiOperation({ summary: 'List all clinical interventions mapped to service' })
  async listServiceInterventions(@Param('id', ParseUUIDPipe) id: string) {
    return this.ecosystemAdmin.listServiceInterventions(id);
  }

  @Post('services/interventions/link')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('service.catalog.manage')
  @ApiOperation({ summary: 'Admin link clinical intervention to service type' })
  async linkServiceIntervention(@Body() dto: LinkServiceInterventionDto) {
    return this.ecosystemAdmin.linkServiceIntervention(dto);
  }

  @Delete('services/:serviceTypeId/interventions/:interventionId')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('service.catalog.manage')
  @ApiOperation({ summary: 'Admin unlink clinical intervention from service type' })
  async unlinkServiceIntervention(
    @Param('serviceTypeId', ParseUUIDPipe) serviceTypeId: string,
    @Param('interventionId', ParseUUIDPipe) interventionId: string,
  ) {
    return this.ecosystemAdmin.unlinkServiceIntervention(serviceTypeId, interventionId);
  }

  @Get('services/:id/delivery-modes')
  @ApiOperation({ summary: 'List orthogonal delivery modes configured for service' })
  async listServiceDeliveryModes(@Param('id', ParseUUIDPipe) id: string) {
    return this.ecosystemAdmin.listServiceDeliveryModes(id);
  }

  @Post('services/delivery-modes')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('service.catalog.manage')
  @ApiOperation({ summary: 'Admin configure delivery mode (Channel x Setting x Execution)' })
  async upsertServiceDeliveryMode(@Body() dto: UpsertServiceDeliveryModeDto) {
    return this.ecosystemAdmin.upsertServiceDeliveryMode(dto);
  }

  @Get('services/:id/topics')
  @ApiOperation({ summary: 'List health topics (H01-H30) linked to service' })
  async listServiceTopics(@Param('id', ParseUUIDPipe) id: string) {
    return this.ecosystemAdmin.listServiceTopics(id);
  }

  @Post('services/topics/link')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('service.catalog.manage')
  @ApiOperation({ summary: 'Admin link health taxonomy topic to service with commercial guards' })
  async linkServiceTopic(@Body() dto: LinkServiceTopicDto) {
    return this.ecosystemAdmin.linkServiceTopic(dto);
  }

  @Delete('services/:serviceTypeId/topics/:topicCode')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('service.catalog.manage')
  @ApiOperation({ summary: 'Admin unlink health topic from service' })
  async unlinkServiceTopic(
    @Param('serviceTypeId', ParseUUIDPipe) serviceTypeId: string,
    @Param('topicCode') topicCode: string,
  ) {
    return this.ecosystemAdmin.unlinkServiceTopic(serviceTypeId, topicCode);
  }

  @Get('services/:id/full-summary')
  @ApiOperation({ summary: 'Full ecosystem breakdown: interventions, delivery modes, topic linkages' })
  async getServiceFullEcosystem(@Param('id', ParseUUIDPipe) id: string) {
    return this.ecosystemAdmin.getServiceFullEcosystem(id);
  }
}
