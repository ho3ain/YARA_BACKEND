import { ValidationPipe, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create(AppModule);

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
}
bootstrap();
