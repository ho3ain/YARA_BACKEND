import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../decorators/user.decorator';
import { JwtAccessGuard } from '../guards/jwt-access.guard';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import {
  RegisterDeviceDto,
  UnregisterDeviceDto,
} from '../dtos/register-device.dto';
import { UserDeviceService } from '../services/user-device.service';

@ApiTags('devices')
@Controller('user/devices')
@UseGuards(JwtAccessGuard)
export class UserDeviceController {
  constructor(private readonly deviceService: UserDeviceService) {}

  @ApiBearerAuth('bearer')
  @Post()
  async register(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.deviceService.registerDevice(user.user_id, dto);
  }

  /** Idempotent and owner-scoped; never reveals another account's device. */
  @ApiBearerAuth('bearer')
  @Post('unregister')
  async unregister(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UnregisterDeviceDto,
  ): Promise<void> {
    await this.deviceService.unregisterDevice(user.user_id, dto.device_token);
  }
}
