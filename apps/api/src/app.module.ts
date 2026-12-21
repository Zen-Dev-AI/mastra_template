import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { GLOBAL_PROVIDERS } from './common/global-providers.js';
import {
  requestLogLevel,
  serializeRequest,
  serializeResponse,
} from './common/logging/http-logging.js';
import { type EnvConfig, validateEnv } from './config/env.schema.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthModule } from './health/health.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      providers: [],
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        const nodeEnv = config.get('NODE_ENV', { infer: true });
        return {
          pinoHttp: {
            level: nodeEnv === 'test' ? 'silent' : 'info',
            genReqId: (req, res) => {
              const incoming = req.headers['x-request-id'];
              const id =
                typeof incoming === 'string' && incoming.length > 0
                  ? incoming
                  : randomUUID();
              res.setHeader('x-request-id', id);
              return id;
            },
            serializers: { req: serializeRequest, res: serializeResponse },
            customLogLevel: requestLogLevel,
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                "res.headers['set-cookie']",
              ],
              censor: '[REDACTED]',
            },
            transport:
              nodeEnv === 'development'
                ? {
                    target: 'pino-pretty',
                    options: {
                      singleLine: true,
                      colorize: true,
                    },
                  }
                : undefined,
          },
        };
      },
    }),
    DatabaseModule,
    HealthModule,
  ],
  providers: GLOBAL_PROVIDERS,
})
export class AppModule {}
