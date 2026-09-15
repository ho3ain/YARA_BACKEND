import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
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
  @ApiOkResponse({ schema: { type: 'object', properties: { principal_id: { type: 'string' }, created: { type: 'boolean' } } } })
  @ApiOperation({ summary: 'Claim or refresh this installation’s identity' })
  async register(@Body() dto: RegisterInstallDto, @Req() request: Request) {
    return this.principals.register({
      secret: dto.secret,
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
  })
  async link(
    @AuthUser() actor: AuthenticatedUser,
    @Body() body: { principal_id?: string },
  ) {
    if (!body?.principal_id) {
      return { linked: false, reason: 'NO_PRINCIPAL' as const };
    }
    const linked = await this.principals.linkToUser(body.principal_id, actor.user_id);
    return { linked, reason: linked ? ('LINKED' as const) : ('NOT_LINKABLE' as const) };
  }
}
