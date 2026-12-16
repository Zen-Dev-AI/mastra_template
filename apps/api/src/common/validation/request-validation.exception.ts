import {
  BadRequestException,
  HttpStatus,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';

/** One Standard Schema issue, as `StandardSchemaValidationPipe` reports it. */
export type ValidationIssue = Parameters<
  NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>
>[0][number];

/**
 * The API's one validation error: thrown by the global
 * `StandardSchemaValidationPipe` when a `@Body`/`@Query`/`@Param` value fails
 * its schema. Its message is every issue as `path: message`, joined by `; `,
 * which `AllExceptionsFilter` returns as the `ApiErrorResponse` message.
 */
export class RequestValidationException extends BadRequestException {
  constructor(readonly issues: readonly ValidationIssue[]) {
    super({
      statusCode: HttpStatus.BAD_REQUEST,
      message: formatIssues(issues),
      error: 'Bad Request',
    });
  }
}

function formatIssues(issues: readonly ValidationIssue[]): string {
  const message = issues
    .map((issue) => {
      const path = (issue.path ?? []).map((segment) =>
        String(typeof segment === 'object' ? segment.key : segment),
      );
      return path.length > 0
        ? `${path.join('.')}: ${issue.message}`
        : issue.message;
    })
    .join('; ');
  return message || 'Validation failed';
}
