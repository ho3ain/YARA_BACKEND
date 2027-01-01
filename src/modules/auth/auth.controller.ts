import {
  Controller,
  Post,
  Body,
  UseGuards,
  Req,
  Get,
  Patch,
  HttpCode,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { AuthService } from './auth.service';
import { PermissionsService } from './services/permissions.service';
import { workspacesForRole } from './workspaces';
import { RegisterDto } from './dtos/register.dto';
import { RegisterProviderDto } from './dtos/register-provider.dto';
import { LoginDto } from './dtos/login.dto';
import { RefreshTokenDto } from './dtos/refresh-token.dto';
import { LogoutDto } from './dtos/logout.dto';
import { AcceptTermsDto } from './dtos/accept-terms.dto';
import { UpdateUserDto } from './dtos/update-user.dto';

import { JwtAccessGuard } from './guards/jwt-access.guard';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';
import { PanelAccessGuard } from './guards/panel-access.guard';
import { assertPanelAccess } from './panel-access';
import { AuthUser } from './decorators/user.decorator';

import type { AuthenticatedUser } from './interfaces/authenticated-user.interface';

import { RequestOtpDto } from './dtos/request-otp.dto';
import { VerifyOtpDto } from './dtos/verify-otp.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private service: AuthService,
    private readonly permissions: PermissionsService,
  ) {}

  @Post('phone/request-otp')
  @HttpCode(200)
  async requestOtp(@Body() dto: RequestOtpDto) {
    return this.service.requestOtp(dto.phone);
  }

  @Post('phone/verify-otp')
  @HttpCode(200)
  async verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request) {
    return this.service.verifyOtp(
      dto.phone,
      dto.code,
      req.ip ?? '',
      req.headers['user-agent'] ?? '',
    );
  }

  /** @deprecated Use phone auth instead */
  @Post('register/patient')
  @HttpCode(201)
  registerPatient(@Body() dto: RegisterDto & { preferred_language?: string }) {
    return this.service.registerPatient(dto);
  }

  @Post('register/provider')
  @HttpCode(201)
  registerProvider(@Body() dto: RegisterProviderDto) {
    return this.service.registerProvider(dto);
  }

  @Post('register/pharmacist')
  @HttpCode(201)
  registerPharmacist(@Body() dto: RegisterDto) {
    return this.service.registerPharmacist(dto);
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const user = await this.service.validateUser(dto.email, dto.password);

    // Defensive only — validateUser throws instead of returning null; kept
    // consistent with the service's stable code + generic message.
    if (!user) {
      throw new UnauthorizedException({
        message: 'Invalid credentials',
        error_code: 'AUTH.INVALID_CREDENTIALS',
      });
    }

    return this.service.login(
      user,
      req.ip ?? '',
      req.headers['user-agent'] ?? '',
    );
  }

  @UseGuards(JwtRefreshGuard)
  @ApiBearerAuth('bearer')
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.service.refreshToken(
      dto.refresh_token,
      req.ip ?? '',
      req.headers['user-agent'] ?? '',
    );
  }

  /**
   * Panel credential exchange. The mobile /auth/login contract remains
   * unchanged; this route additionally requires a current staff role before
   * AuthService.login can create a session or sign either token.
   */
  @Post('panel/login')
  @HttpCode(200)
  async panelLogin(@Body() dto: LoginDto, @Req() req: Request) {
    const user = await this.service.validateUser(dto.email, dto.password);
    assertPanelAccess(user.role);

    return this.service.login(
      user,
      req.ip ?? '',
      req.headers['user-agent'] ?? '',
    );
  }

  /** Panel refresh re-checks the DB role inside AuthService before rotation. */
  @UseGuards(JwtRefreshGuard)
  @ApiBearerAuth('bearer')
  @Post('panel/refresh')
  @HttpCode(200)
  async panelRefresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.service.refreshToken(
      dto.refresh_token,
      req.ip ?? '',
      req.headers['user-agent'] ?? '',
      { panelOnly: true },
    );
  }

  @UseGuards(JwtAccessGuard, PanelAccessGuard)
  @ApiBearerAuth('bearer')
  @Get('panel/me')
  @HttpCode(200)
  async panelMe(@AuthUser() actor: AuthenticatedUser) {
    return this.identity(actor);
  }

  @UseGuards(JwtAccessGuard)
  @ApiBearerAuth('bearer')
  @Get('me')
  @HttpCode(200)
  async me(@AuthUser() actor: AuthenticatedUser) {
    return this.identity(actor);
  }

  /**
   * One identity projection for both audiences. The role comes from the JWT
   * access strategy, which reloads the current database user; permissions and
   * workspaces are resolved server-side rather than trusted from token claims.
   */
  private async identity(actor: AuthenticatedUser) {
    const user = await this.service.getUserById(actor.user_id);
    // OPS-023: the panel consumes the SAME live permission contract that
    // PermissionGuard enforces per request, resolved fail-closed here.
    const permissions = await this.permissions.loadForUser(actor.user_id);
    return {
      user_id: user.user_id,
      email: user.email,
      role: actor.role,
      permissions,
      // SUPER-ADMIN FOUNDATION §3 — reachability is derived from the verified
      // role, never from a client claim. Every workspace request is still
      // authorized independently by its real guards and scoped services.
      workspaces: workspacesForRole(actor.role),
      onboarding_completed: user.onboarding_completed,
      preferred_language: user.preferred_language,
      must_change_password: user.must_change_password === true,
    };
  }

  @UseGuards(JwtAccessGuard)
  @ApiBearerAuth('bearer')
  @Post('accept-terms')
  @HttpCode(200)
  async acceptTerms(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: AcceptTermsDto,
  ) {
    if (!dto.termsVersion) {
      throw new UnauthorizedException('Terms version is required.');
    }

    return this.service.acceptTerms(user.user_id, dto.termsVersion);
  }

  @UseGuards(JwtAccessGuard)
  @ApiBearerAuth('bearer')
  @Patch('profile')
  @HttpCode(200)
  async updateUserProfile(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdateUserDto,
  ) {
    if (dto.preferred_language !== undefined) {
      await this.service.updateUserLanguage(
        user.user_id,
        dto.preferred_language,
      );
    }

    return { message: 'User profile updated successfully.' };
  }

  @UseGuards(JwtAccessGuard)
  @ApiBearerAuth('bearer')
  @Patch('onboarding-status')
  @HttpCode(200)
  async updateOnboardingStatus(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: { completed: boolean },
  ) {
    return this.service.updateOnboardingStatus(user.user_id, dto.completed);
  }

  @ApiBearerAuth('bearer')
  @Post('logout')
  @HttpCode(200)
  logout(@Body() dto: LogoutDto) {
    return this.service.logout(dto.refresh_token);
  }
}
