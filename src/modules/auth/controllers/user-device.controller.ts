import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../decorators/user.decorator';
import { JwtAccessGuard } from '../guards/jwt-access.guard';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { RegisterDeviceDto } from '../dtos/register-device.dto';
import { UserDeviceService } from '../services/user-device.service';

@ApiTags('devices')
@Controller('devices')
@UseGuards(JwtAccessGuard)
export class UserDeviceController {
  constructor(private readonly deviceService: UserDeviceService) {}

  @ApiBearerAuth('bearer')
  @Post('register')
  async register(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.deviceService.registerDevice(user.user_id, dto);
  }
}
