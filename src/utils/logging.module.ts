import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL || 'info',
        transport:
          process.env.NODE_ENV !== 'production'
            ? {
                target: 'pino-pretty',
              }
            : undefined,
        serializers: {
          req(req) {
            return {
              method: req.method,
              url: req.url,
              userId: req.user?.user_id,
            };
          },
        },
      },
    }),
  ],
})
export class LoggingModule {}
