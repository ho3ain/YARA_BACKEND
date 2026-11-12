import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { LoggingMailTransport } from './logging-mail.transport';
import { MAIL_TRANSPORT } from './mail-transport.interface';
import { SmtpMailTransport } from './smtp-mail.transport';

/**
 * MailModule — provides the single `MAIL_TRANSPORT` token.
 *
 * `MAIL_TRANSPORT=smtp` selects nodemailer; anything else (the default) selects
 * the logging transport. Choosing a real gateway must be an explicit act of
 * configuration, so a fresh deployment can never email a patient's medical
 * report through an unauthenticated relay by accident.
 */
@Global()
@Module({
  // Imported explicitly (not merely relying on the app-level global config) so
  // the transport is instantiable in isolation — in tests and in any host
  // module that does not register ConfigModule as global.
  imports: [ConfigModule],
  providers: [
    LoggingMailTransport,
    SmtpMailTransport,
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService, SmtpMailTransport, LoggingMailTransport],
      useFactory: (
        config: ConfigService,
        smtp: SmtpMailTransport,
        logging: LoggingMailTransport,
      ) =>
        String(config.get('MAIL_TRANSPORT') ?? 'logging').toLowerCase() ===
        'smtp'
          ? smtp
          : logging,
    },
  ],
  exports: [MAIL_TRANSPORT],
})
export class MailModule {}
