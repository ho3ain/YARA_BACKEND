import { Repository } from 'typeorm';
import { validate } from 'class-validator';
import { UserDevice } from '../../../entities/auth/user-device.entity';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { UnregisterDeviceDto } from '../dtos/register-device.dto';
import { UserDeviceService } from './user-device.service';
import { UserDeviceController } from '../controllers/user-device.controller';

describe('owner-scoped push devices', () => {
  it('unregisters only the authenticated owner token, not another user', async () => {
    const repo = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
    const service = new UserDeviceService(
      repo as unknown as Repository<UserDevice>,
    );
    const controller = new UserDeviceController(service);
    await controller.unregister({ user_id: 'owner-a' } as AuthenticatedUser, {
      device_token: 'device-token',
    });
    expect(repo.update).toHaveBeenCalledWith(
      { user_id: 'owner-a', device_token: 'device-token' },
      { is_active: false },
    );
  });
  it('reactivates an existing owner token and updates platform metadata', async () => {
    const row = {
      user_id: 'owner-a',
      device_token: 'token',
      is_active: false,
      platform: 'ios',
    };
    const repo = {
      findOne: jest.fn().mockResolvedValue(row),
      save: jest.fn((value: UserDevice) => Promise.resolve(value)),
    };
    const service = new UserDeviceService(
      repo as unknown as Repository<UserDevice>,
    );
    await service.registerDevice('owner-a', {
      device_token: 'token',
      platform: 'android',
    });
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { user_id: 'owner-a', device_token: 'token' },
    });
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ is_active: true, platform: 'android' }),
    );
  });
  it('rejects an empty token at the request boundary', async () => {
    const dto = new UnregisterDeviceDto();
    dto.device_token = '';
    expect(await validate(dto)).not.toHaveLength(0);
  });
});
