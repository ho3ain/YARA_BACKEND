import { HttpException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, urlencoded } from 'express';
import type { Request, Response, NextFunction } from 'express';

/**
 * Install BOTH scoped and global parsers before Nest initializes routes.
 * Nest detects an existing parser by function name, not mount path. A scoped
 * `jsonParser` alone therefore suppresses Nest's global JSON parser and leaves
 * auth/refresh and every other JSON endpoint with an empty body.
 */
export function configureRequestBodyParsers(
  app: Pick<NestExpressApplication, 'use'>,
): void {
  // Only owner CV routes receive the larger budget. Never raise it globally.
  app.use('/professionals/me', json({ limit: '512kb' }));
  app.use(json({ limit: '100kb' }));
  app.use(urlencoded({ extended: true, limit: '100kb' }));
  app.use(normalizeRequestBodyError);
}

/** Runs before Nest wraps SyntaxError and loses body-parser's safe error type. */
function normalizeRequestBodyError(
  error: unknown,
  _request: Request,
  _response: Response,
  next: NextFunction,
): void {
  if (
    error instanceof Error &&
    'type' in error &&
    'status' in error &&
    typeof error.type === 'string'
  ) {
    const parserErrors: Record<
      string,
      { status: number; code: string; message: string }
    > = {
      'entity.parse.failed': {
        status: 400,
        code: 'BAD_REQUEST',
        message: 'Invalid JSON request body',
      },
      'entity.too.large': {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body is too large',
      },
      'charset.unsupported': {
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Unsupported request charset',
      },
      'encoding.unsupported': {
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Unsupported request encoding',
      },
      'request.size.invalid': {
        status: 400,
        code: 'BAD_REQUEST',
        message: 'Invalid request body size',
      },
      'request.aborted': {
        status: 400,
        code: 'BAD_REQUEST',
        message: 'Request body was interrupted',
      },
    };
    const mapped = Object.hasOwn(parserErrors, error.type)
      ? parserErrors[error.type]
      : undefined;
    if (mapped && error.status === mapped.status) {
      next(
        new HttpException(
          { code: mapped.code, message: mapped.message },
          mapped.status,
        ),
      );
      return;
    }
  }
  next(error);
}
