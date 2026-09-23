import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  ChangePasswordDto,
  CompletePasswordResetDto,
} from '../dtos/password.dtos';
import { AccountPasswordService } from '../services/account-password.service';

function requestContext(req: Request) {
  const correlation = req.headers?.['x-request-id'];
  return {
    ip: req.ip,
    correlationId: typeof correlation === 'string' ? correlation : undefined,
  };
}

/**
 * Password change (any authenticated account) and public reset completion.
 *
 * Registered beside admin users so the audit write can live outside AuthService
 * (AuditModule already imports AuthModule). The public reset route is
 * allowlisted in the route-coverage spec: the token is the credential.
 */
@ApiTags('auth')
@Controller('auth')
export class AccountPasswordController {
  constructor(private readonly passwords: AccountPasswordService) {}

  @Post('password/change')
  @HttpCode(200)
  @UseGuards(JwtAccessGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary:
      'Change the signed-in account password. Revokes sessions. Does not return the password or hash.',
  })
  change(
    @Body() dto: ChangePasswordDto,
    @AuthUser() actor: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.passwords.changePassword(actor, dto, requestContext(req));
  }

  @Post('password/reset')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Complete a password reset with the single-use token. Does not return the token, password, or hash.',
  })
  complete(@Body() dto: CompletePasswordResetDto, @Req() req: Request) {
    return this.passwords.completePasswordReset(dto, requestContext(req));
  }
}
