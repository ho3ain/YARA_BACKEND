import { ProfessionalAuthorityGuard } from '../security/guards/professional-authority.guard';
import { ProfessionalOwnerSurface } from '../security/decorators/professional-owner-surface.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiConsumes,
  ApiHeader,
  ApiBody,
  ApiOkResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { ProfessionalService } from './professional.service';
import {
  ProfessionalDirectoryQuery,
  SaveProfessionalDto,
  ProfessionalDirectoryResponseDto,
  PublicProfessionalResponseDto,
} from './professional.dto';
import {
  imageRevision,
  mediaSlot,
  sanitizeProfessionalImage,
} from './professional-media';

@ApiTags('professional-public-profile')
@ApiBearerAuth()
@Controller('professionals/me')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Permissions('professional.profile.manage')
@Roles('doctor', 'pharmacist')
@ProfessionalOwnerSurface()
export class ProfessionalOwnerController {
  constructor(private readonly service: ProfessionalService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  me(@AuthUser() actor: AuthenticatedUser) {
    return this.service.me(actor);
  }
  @Patch()
  @ApiOperation({
    description:
      'No idempotency-key replay cache is supported. Explicit revision CAS rejects stale or repeated writes with 409. Phase1 applicants cannot publish through this legacy presentation API; private editing and explicit unpublish remain available.',
  })
  save(@AuthUser() actor: AuthenticatedUser, @Body() dto: SaveProfessionalDto) {
    return this.service.save(actor, dto);
  }
  @Post('media/:slot')
  @ApiOperation({
    description:
      'No idempotency-key replay cache is supported. If-Match revision CAS rejects stale or repeated uploads with 409. Phase1 owners cannot replace publicly visible media; private uploads remain available.',
  })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @ApiHeader({
    name: 'If-Match',
    required: true,
    schema: { type: 'integer', minimum: 0 },
    description: 'Current owner revision; stale uploads return 409',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  async upload(
    @AuthUser() actor: AuthenticatedUser,
    @Param('slot') value: string,
    @Headers('if-match') revision: string | undefined,
    @UploadedFile() file: { buffer: Buffer; size: number; mimetype: string },
  ) {
    const slot = mediaSlot(value);
    return this.service.setMedia(
      actor,
      slot,
      await sanitizeProfessionalImage(file, slot),
      imageRevision(revision),
    );
  }
  @Delete('media/:slot')
  @ApiOperation({
    description:
      'No idempotency-key replay cache is supported. If-Match revision CAS rejects a stale or repeated deletion with 409; reload owner state before retrying.',
  })
  @ApiHeader({
    name: 'If-Match',
    required: true,
    schema: { type: 'integer', minimum: 0 },
  })
  remove(
    @AuthUser() actor: AuthenticatedUser,
    @Param('slot') value: string,
    @Headers('if-match') revision: string | undefined,
  ) {
    return this.service.setMedia(
      actor,
      mediaSlot(value),
      null,
      imageRevision(revision),
    );
  }
}

/** Public means an explicitly published presentation, never a private /profile/me entity. */
@ApiTags('professional-directory')
@Controller('professionals')
export class ProfessionalPublicController {
  constructor(private readonly service: ProfessionalService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: ProfessionalDirectoryResponseDto })
  directory(@Query() query: ProfessionalDirectoryQuery) {
    return this.service.directory(query);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: PublicProfessionalResponseDto })
  @ApiNotFoundResponse({
    description:
      'Absent, unpublished, unverified, suspended or no longer a professional',
  })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.publicProfile(id);
  }
  @Get(':id/media/:slot')
  async image(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slot') value: string,
    @Res() response: Response,
  ) {
    const bytes = await this.service.publicMedia(id, mediaSlot(value));
    response.set({
      'Content-Type': 'image/webp',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'",
    });
    response.send(bytes);
  }
}
