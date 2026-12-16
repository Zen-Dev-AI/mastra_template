import {
  type Provider,
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE, Reflector } from '@nestjs/core';
import { AllExceptionsFilter } from './filters/all-exceptions.filter.js';
import { RequestValidationException } from './validation/request-validation.exception.js';

/**
 * The app-wide filter, pipe and interceptor, registered by `AppModule` (and by
 * tests that need the same HTTP behaviour without its config and database).
 *
 * - `StandardSchemaValidationPipe` validates each `@Body`/`@Query`/`@Param`
 *   against the `schema` its decorator names, and returns the parsed value.
 *   It skips a param with no schema: `controller-schemas.spec.ts` fails then.
 * - `StandardSchemaSerializerInterceptor` parses each response with the schema
 *   from `@SerializeOptions({ schema })`, which drops fields it doesn't list.
 */
export const GLOBAL_PROVIDERS: Provider[] = [
  {
    provide: APP_FILTER,
    useClass: AllExceptionsFilter,
  },
  {
    provide: APP_PIPE,
    useFactory: () =>
      new StandardSchemaValidationPipe({
        exceptionFactory: (issues) => new RequestValidationException(issues),
      }),
  },
  {
    provide: APP_INTERCEPTOR,
    inject: [Reflector],
    useFactory: (reflector: Reflector) =>
      new StandardSchemaSerializerInterceptor(reflector),
  },
];
