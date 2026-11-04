import { NotificationChannel } from '../enums/notification-channel.enum';
import { CareCircleLifecycleNotifier } from './care-circle-lifecycle-notifier.service';

describe('CareCircleLifecycleNotifier (spec §10.2)', () => {
  it('creates an in-app SYSTEM notification with care_circle metadata and a stable idempotency key', async () => {
    const create = jest.fn(() => Promise.resolve([{}]));
    const notifier = new CareCircleLifecycleNotifier({
      create,
    } as never);

    await notifier.notify({
      userId: 'user-1',
      event: 'connection.accepted',
      subject: 's',
      body: 'b',
      entityId: 'conn-1',
    });

    // Account-level lifecycle events must not bind a patient_id (clinical
    // delivery authorization would fail closed for non-self recipients).
    const dto = (create.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(dto.patient_id).toBeUndefined();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        channels: [NotificationChannel.IN_APP],
        metadata: {
          category: 'care_circle',
          event: 'connection.accepted',
          entity_id: 'conn-1',
        },
        idempotency_key: 'care-circle:connection.accepted:conn-1:user-1',
      }),
    );
  });

  it('never throws when the creator fails (lifecycle change must not roll back)', async () => {
    const create = jest.fn(() => Promise.reject(new Error('db down')));
    const notifier = new CareCircleLifecycleNotifier({
      create,
    } as never);

    await expect(
      notifier.notify({
        userId: 'user-1',
        event: 'care_task.completed',
        subject: 's',
        body: 'b',
        entityId: 'task-1',
      }),
    ).resolves.toBeUndefined();
  });
});
