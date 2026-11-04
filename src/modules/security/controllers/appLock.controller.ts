import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { AppLockService, type AppLockState } from '../services/appLock.service';

/**
 * The app-lock surface behind «امنیت و ورود».
 *
 * `/failure` is the endpoint an attacker would hammer, so it carries its own
 * throttle on top of the server-side backoff: the combination is what makes
 * "guess 0000..9999" take hours across reinstalls rather than seconds.
 *
 * Recovery is three calls on purpose — request, verify, reset — so a response
 * that leaks (logs, a proxy) cannot by itself destroy the PIN: destroying it
 * needs the one-time verifier, which is single-use and expires in five minutes.
 */
@ApiTags('account')
@ApiBearerAuth('bearer')
@Controller('account/app-lock')
@UseGuards(JwtAccessGuard)
export class AppLockController {
  constructor(private readonly lock: AppLockService) {}

  @Get()
  @HttpCode(200)
  @ApiOperation({ summary: 'Current app-lock state for the account' })
  async state(@AuthUser() actor: AuthenticatedUser): Promise<AppLockState> {
    return this.lock.get(actor.user_id);
  }

  @Post('enable')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Record that a PIN was enrolled on this device',
    description:
      'The PIN itself is hashed and stored in the device keystore only.',
  })
  async enable(@AuthUser() actor: AuthenticatedUser): Promise<AppLockState> {
    return this.lock.enable(actor.user_id);
  }

  @Post('disable')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn the app lock off (the client must have verified the PIN)',
  })
  async disable(@AuthUser() actor: AuthenticatedUser): Promise<AppLockState> {
    return this.lock.disable(actor.user_id);
  }

  @Patch('biometric')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remember whether this account allows biometric unlock',
  })
  async biometric(
    @AuthUser() actor: AuthenticatedUser,
    @Body() body: { enabled: boolean },
  ): Promise<AppLockState> {
    return this.lock.setBiometric(actor.user_id, !!body?.enabled);
  }

  @Post('failure')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Report a wrong PIN; the returned cooldown must be obeyed',
  })
  async failure(@AuthUser() actor: AuthenticatedUser) {
    return this.lock.reportFailure(actor.user_id);
  }

  @Post('verified')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Report a successful unlock so the failure counter resets',
  })
  async verified(@AuthUser() actor: AuthenticatedUser): Promise<AppLockState> {
    return this.lock.reportSuccess(actor.user_id);
  }

  @Post('recovery/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Email a one-time code for a forgotten PIN' })
  async recoveryRequest(@AuthUser() actor: AuthenticatedUser) {
    return this.lock.startRecovery(actor.user_id);
  }

  @Post('recovery/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Check the emailed code and receive the single-use verifier',
  })
  async recoveryVerify(
    @AuthUser() actor: AuthenticatedUser,
    @Body() body: { code: string },
  ) {
    return this.lock.verifyRecoveryCode(
      actor.user_id,
      String(body?.code ?? ''),
    );
  }

  @Post('recovery/reset')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Spend the verifier: destroy the lost PIN, require a new enrolment',
  })
  async recoveryReset(
    @AuthUser() actor: AuthenticatedUser,
    @Body() body: { verifier: string },
  ) {
    return this.lock.finishRecovery(
      actor.user_id,
      String(body?.verifier ?? ''),
    );
  }
}
