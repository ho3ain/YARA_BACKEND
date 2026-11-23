import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { LinkInstallDto } from '../dto/link-install.dto';
import { RegisterInstallDto } from '../dto/register-install.dto';
import { DevicePrincipalService } from '../services/devicePrincipal.service';

/**
 * Installation identity for a device with no account yet.
 *
 * `POST /auth/device/register` is intentionally unauthenticated (that is the
 * point) and throttled hard; it can only ever create or refresh the caller's
 * own principal, because the caller must already hold the secret to be seen
 * again afterwards.
 *
 * `POST /auth/device/link` runs once, right after a successful registration, so
 * the guest's export history follows the new account instead of being dropped.
 * It is JWT-guarded on purpose: proof of owning the new account is what allows
 * the merge, and a random install principal cannot be attached to somebody
 * else's account by guessing an id.
 */
@ApiTags('account')
@Controller('auth/device')
export class DeviceRegistrationController {
  constructor(private readonly principals: DevicePrincipalService) {}

  @Post('register')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        principal_id: { type: 'string' },
        created: { type: 'boolean' },
      },
    },
  })
  @ApiOperation({ summary: 'Claim or refresh this installation’s identity' })
  async register(@Body() dto: RegisterInstallDto, @Req() request: Request) {
    const secret = dto.secret ?? dto.install_secret;
    return this.principals.register({
      secret: secret ?? '',
      platform: dto.platform,
      appVersion: dto.app_version,
      ip: request.ip ?? null,
    });
  }

  // Only `link` is guarded — `register` is deliberately public (an installation
  // has no account yet), so the bearer requirement is declared per method rather
  // than per class; a class-level decorator would misdocument `register`.
  @ApiBearerAuth('bearer')
  @UseGuards(JwtAccessGuard)
  @Post('link')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Attach an installation principal to the account just created',
    description:
      'Requires proof of possession of the installation secret. A principal id alone is not a credential and is rejected with 401; a principal already linked to another account answers 409 INSTALL_ALREADY_LINKED and is never re-pointed.',
  })
  async link(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: LinkInstallDto,
    @Headers('x-install-secret') headerSecret?: string,
  ) {
    const linked = await this.principals.linkToUser(
      dto.principal_id,
      dto.install_secret ?? headerSecret,
      actor.user_id,
    );
    return {
      linked: true,
      reason: linked ? ('LINKED' as const) : ('ALREADY_LINKED' as const),
    };
  }
}
