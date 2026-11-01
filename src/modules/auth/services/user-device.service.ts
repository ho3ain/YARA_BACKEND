import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserDevice } from '../../../entities/auth/user-device.entity';
import { RegisterDeviceDto } from '../dtos/register-device.dto';

@Injectable()
export class UserDeviceService {
  constructor(
    @InjectRepository(UserDevice)
    private readonly deviceRepo: Repository<UserDevice>,
  ) {}

  async registerDevice(userId: string, dto: RegisterDeviceDto) {
    let device = await this.deviceRepo.findOne({
      where: { user_id: userId, device_token: dto.device_token },
    });

    if (device) {
      device.last_used_at = new Date();
      device.is_active = true;
      device.platform = dto.platform;
      return this.deviceRepo.save(device);
    }

    device = this.deviceRepo.create({
      user_id: userId,
      device_token: dto.device_token,
      platform: dto.platform,
    });

    return this.deviceRepo.save(device);
  }

  async unregisterDevice(userId: string, deviceToken: string) {
    await this.deviceRepo.update(
      { user_id: userId, device_token: deviceToken },
      { is_active: false },
    );
  }
}
