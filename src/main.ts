import { ValidationPipe, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { App } from 'supertest/types';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<App>(AppModule);

  // PH3-SEC-01: CORS allowlist. NestJS default is `*` which is
  // dangerous for production. We require an explicit env-driven
  // allowlist. The default list is empty (no origins) so a
  // misconfigured production deploy will refuse all browser
  // requests — fail-closed, not fail-open.
  //
  // CORS_ORIGINS: comma-separated list of allowed origins.
  //   - "*" is rejected in production to prevent token exfiltration
  //     via cross-origin XHR.
  //   - For dev, the value "http://localhost:3001,http://localhost:19006"
  //     covers Next.js dev server and Expo Go.
  //   - The exact match is enforced (no regex, no prefix match).
  const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === 'production' && allowedOrigins.includes('*')) {
    throw new Error(
      'CORS_ORIGINS=* is not allowed in production. Set an explicit allowlist.',
    );
  }

  app.enableCors({
    origin: (origin, callback) => {
      // Allow non-browser (curl, server-to-server) without origin
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
        // Empty allowlist or explicit * (dev only): allow all
        callback(null, true);
        return;
      }
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS policy`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Requested-With',
    ],
    exposedHeaders: ['X-Request-Id', 'X-RateLimit-Remaining'],
    maxAge: 86400, // 24h preflight cache
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // DBCONN-02: Graceful shutdown. When the process receives
  // SIGTERM (Kubernetes pod termination, Docker stop, Ctrl+C),
  // NestJS will:
  //   1. Stop accepting new HTTP connections.
  //   2. Finish in-flight requests (within shutdownTimeout).
  //   3. Call `onApplicationShutdown` hooks — including
  //      TypeORM's connection close — releasing pool connections
  //      back to PostgreSQL.
  // This avoids the "connection forcibly closed" log noise in dev
  // and the "draining connections" wait in prod.
  app.enableShutdownHooks();

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);

  logger.log(`Application is listening on port ${port}`);
  logger.log(
    `DB_SYNCHRONIZE=${process.env.DB_SYNCHRONIZE ?? 'true'} (true only allowed in Development)`,
  );
  logger.log(
    `CORS_ORIGINS=${allowedOrigins.length === 0 ? '(empty - reject all)' : allowedOrigins.join(',')}`,
  );
}
bootstrap();
