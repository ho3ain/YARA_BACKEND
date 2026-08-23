import { AuthGuard } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';

/** Backward-compatible guard name using the canonical access-token strategy. */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt-access') {}
