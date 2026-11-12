import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import sharp from 'sharp';
import { mediaSlot, sanitizeProfessionalImage } from './professional-media';
import {
  SaveProfessionalDto,
  ProfessionalDirectoryQuery,
} from './professional.dto';
import { ProfessionalService } from './professional.service';
import { PublicProfessional } from './professional.entity';
import type { AuditService } from '../audit/services/audit.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/enums/user-role.enum';

const actor: AuthenticatedUser = {
  user_id: 'owner',
  sub: 'owner',
  role: UserRole.DOCTOR,
};
const row = {
  profile_id: 'public-id',
  owner_user_id: 'owner',
  revision: 2,
  published: true,
  published_role: 'doctor',
  headline: 'Doctor',
  about: '',
  city: '',
  practice_address: '',
  specialties: [],
  skills: [],
  languages: [],
  experience: [],
  education: [],
  awards: [],
  has_avatar: true,
  has_banner: false,
} as unknown as PublicProfessional;
function fixture(status = 'APPROVED', account = 'active') {
  const profiles = {
    findOneBy: jest.fn(() => Promise.resolve({ ...row })),
    create: jest.fn((value: Partial<PublicProfessional>) => value),
  };
  const media = {
    find: jest.fn(() => Promise.resolve([])),
    findOne: jest.fn(() => Promise.resolve({ data: Buffer.from('webp') })),
  };
  const users = {
    findOne: jest.fn(() =>
      Promise.resolve({ user_id: 'owner', role: 'doctor', status: account }),
    ),
  };
  const doctors = {
    findOneBy: jest.fn(() =>
      Promise.resolve({
        first_name: 'Test',
        last_name: 'Doctor',
        license_number: 'TEST-LICENSE',
        verification_status: status,
        verified_note: 'NEVER PUBLIC',
        verified_by: 'PRIVATE',
      }),
    ),
  };
  const repo = {
    findOneBy: jest.fn(() => Promise.resolve({ ...row })),
    create: jest.fn((value: Partial<PublicProfessional>) => value),
    save: jest.fn((value: PublicProfessional) => Promise.resolve(value)),
  };
  const manager = {
    query: jest.fn().mockResolvedValue([{ exists: false }]),
    getRepository: jest.fn((entity: unknown) =>
      entity === PublicProfessional ? repo : users,
    ),
  };
  const db = {
    transaction: jest.fn((fn: (value: typeof manager) => Promise<unknown>) =>
      fn(manager),
    ),
  };
  const audit = {
    log: jest.fn((params: Parameters<AuditService['log']>[0]) =>
      Promise.resolve(params),
    ),
  };
  const service = new ProfessionalService(
    profiles as never,
    media as never,
    users as never,
    doctors as never,
    {} as never,
    {} as never,
    db as never,
    audit as never,
    {
      applyActor: jest.fn().mockResolvedValue(undefined),
      withActor: jest.fn((fn: (m: typeof manager) => Promise<unknown>) =>
        fn(manager),
      ),
    } as never,
  );
  return { service, profiles, media, users, doctors, repo, db, audit, manager };
}

describe('Professional presentation security and validated contracts', () => {
  it('Phase1 applicants cannot publish through the legacy presentation mutation', async () => {
    const f = fixture();
    f.manager.query.mockResolvedValue([{ exists: true }]);
    await expect(
      f.service.save(actor, { revision: 2, published: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.repo.save).not.toHaveBeenCalled();
    await expect(f.service.me(actor)).resolves.toMatchObject({
      can_publish: false,
    });
  });
  it('hides a Phase1 applicant public legacy profile when canonical authority is false', async () => {
    const f = fixture('APPROVED', 'active');
    f.manager.query
      .mockResolvedValueOnce([{ exists: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ allowed: false }]);
    await expect(f.service.publicProfile('public-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
  it('projects only public fields, not owner id, contacts, verification notes or operational metadata', async () => {
    const f = fixture();
    const data = await f.service.publicProfile('public-id');
    expect(data.display_name).toBe('Test Doctor');
    expect(data.identity_verified).toBe(true);
    expect(data.avatar_url).toBe('/professionals/public-id/media/avatar?v=2');
    for (const key of [
      'owner_user_id',
      'user_id',
      'verified_note',
      'verified_by',
      'email',
      'phone_number',
      'settlement_metadata',
      'published',
      'revision',
    ])
      expect(data).not.toHaveProperty(key);
    expect(data.consultation).toEqual({
      direct_booking_enabled: false,
      provider_selection_enabled: false,
    });
  });
  it.each(['PENDING', 'REJECTED'])(
    'hides a %s identity and its media',
    async (status) => {
      const f = fixture(status);
      await expect(f.service.publicProfile('public-id')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        f.service.publicMedia('public-id', 'avatar'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(f.media.findOne).not.toHaveBeenCalled();
    },
  );
  it('hides a suspended identity even when its stored publication flag is true', async () => {
    await expect(
      fixture('APPROVED', 'suspended').service.publicProfile('public-id'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
  it('never reads media bytes for an unpublished profile', async () => {
    const f = fixture();
    f.profiles.findOneBy.mockResolvedValueOnce(null as never);
    await expect(
      f.service.publicMedia('public-id', 'avatar'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(f.media.findOne).not.toHaveBeenCalled();
  });
  it('does not carry a publication consent across a professional role change', async () => {
    const f = fixture();
    f.profiles.findOneBy.mockResolvedValueOnce({
      ...row,
      published_role: 'pharmacist',
    });
    await expect(f.service.publicProfile('public-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
  it('rejects publication without a verified identity and records no success', async () => {
    const f = fixture('PENDING');
    await expect(
      f.service.save(actor, { revision: 2, published: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.repo.save).not.toHaveBeenCalled();
    expect(f.audit.log).not.toHaveBeenCalled();
  });
  it('rejects a stale edit instead of silently overwriting another tab', async () => {
    const f = fixture();
    await expect(
      f.service.save(actor, { revision: 1, about: 'stale' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.repo.save).not.toHaveBeenCalled();
  });
  it('rejects stale image replacement before writing any bytes', async () => {
    const f = fixture();
    await expect(
      f.service.setMedia(actor, 'avatar', Buffer.from('image'), 1),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.repo.save).not.toHaveBeenCalled();
  });
  it('keys every edit to the authenticated owner, never to a payload id', async () => {
    const f = fixture();
    await f.service.save(actor, { revision: 2, headline: 'Saved' });
    expect(f.repo.findOneBy).toHaveBeenCalledWith({ owner_user_id: 'owner' });
    expect(f.repo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        owner_user_id: 'owner',
        headline: 'Saved',
        revision: 3,
      }),
    );
    expect(f.audit.log.mock.calls[0][0].payload).not.toHaveProperty('headline');
  });
  it.each([
    { revision: 0, about: null },
    { revision: 0, skills: null },
    { revision: -1 },
    { revision: 0, published: 'true' },
    { revision: 0, specialties: Array(13).fill('same') },
    {
      revision: 0,
      experience: [
        { title: '', organization: '', period: '', description: '' },
      ],
    },
  ])('rejects malformed or excessive input %#', async (input) => {
    expect(
      (await validate(plainToInstance(SaveProfessionalDto, input))).length,
    ).toBeGreaterThan(0);
  });
  it('validates safe directory bounds and role selection', async () => {
    expect(
      await validate(
        plainToInstance(ProfessionalDirectoryQuery, {
          role: 'doctor',
          page: '2',
          limit: '20',
        }),
      ),
    ).toEqual([]);
    expect(
      (
        await validate(
          plainToInstance(ProfessionalDirectoryQuery, {
            role: 'patient',
            page: '0',
            limit: '200',
          }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
});

describe('Professional image ingestion', () => {
  it.each(['avatar', 'banner'] as const)(
    'reencodes %s to a bounded, metadata-free WebP',
    async (slot) => {
      const buffer = await sharp({
        create: { width: 800, height: 600, channels: 3, background: '#156b64' },
      })
        .withMetadata({ exif: { IFD0: { Artist: 'private' } } })
        .jpeg()
        .toBuffer();
      const data = await sanitizeProfessionalImage(
        { buffer, size: buffer.length, mimetype: 'image/jpeg' },
        slot,
      );
      const meta = await sharp(data).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(slot === 'avatar' ? 512 : 1440);
      expect(meta.height).toBe(slot === 'avatar' ? 512 : 480);
      expect(meta.exif).toBeUndefined();
      expect(data.length).toBeLessThanOrEqual(1024 * 1024);
    },
  );
  it('rejects invalid slot names, SVG, arbitrary bytes, oversized input and MIME spoofing', async () => {
    expect(() => mediaSlot('../avatar')).toThrow(BadRequestException);
    await expect(
      sanitizeProfessionalImage(undefined, 'avatar'),
    ).rejects.toBeInstanceOf(BadRequestException);
    const buffer = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    for (const mimetype of ['image/svg+xml', 'image/png', 'text/html'])
      await expect(
        sanitizeProfessionalImage(
          { buffer, size: buffer.length, mimetype },
          'avatar',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      sanitizeProfessionalImage(
        { buffer, size: 4 * 1024 * 1024, mimetype: 'image/png' },
        'banner',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
