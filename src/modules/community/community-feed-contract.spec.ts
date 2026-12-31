import { CommunityFeedController } from './community-feed.controller';

describe('CommunityFeedController App compatibility contracts', () => {
  function controllerWith(publishers: any, followService: any) {
    const controller = Object.create(
      CommunityFeedController.prototype,
    ) as CommunityFeedController;
    Object.assign(controller, { publishers, followService });
    return controller;
  }

  it('returns both provider follow rows and the legacy publisher id list', async () => {
    const items = [{ follow_id: 'follow-1', provider_user_id: 'doctor-1' }];
    const publishers = {
      getFollowedPublishers: jest.fn().mockResolvedValue(['doctor-1']),
    };
    const followService = {
      getFollowedProviders: jest.fn().mockResolvedValue(items),
    };
    const controller = controllerWith(publishers, followService);

    await expect(
      controller.getMyFollows({ user_id: 'patient-1' } as any),
    ).resolves.toEqual({
      items,
      followed_publisher_ids: ['doctor-1'],
    });
    expect(followService.getFollowedProviders).toHaveBeenCalledWith('patient-1');
    expect(publishers.getFollowedPublishers).toHaveBeenCalledWith('patient-1');
  });

  it('does not query a guest identity for the private follows collection', async () => {
    const publishers = { getFollowedPublishers: jest.fn() };
    const followService = { getFollowedProviders: jest.fn() };
    const controller = controllerWith(publishers, followService);

    await expect(controller.getMyFollows(undefined)).resolves.toEqual({
      items: [],
      followed_publisher_ids: [],
    });
    expect(followService.getFollowedProviders).not.toHaveBeenCalled();
    expect(publishers.getFollowedPublishers).not.toHaveBeenCalled();
  });
});
