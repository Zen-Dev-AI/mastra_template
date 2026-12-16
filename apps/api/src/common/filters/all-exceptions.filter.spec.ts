import {
  type ArgumentsHost,
  BadRequestException,
  HttpStatus,
} from '@nestjs/common';
import { ApiErrorResponseSchema } from '@repo/contracts/errors';
import { vi } from 'vitest';
import { z } from 'zod';
import { RequestValidationException } from '../validation/request-validation.exception.js';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function createMockHost(requestId?: string) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const getHeader = vi.fn(() => requestId);

  const host = {
    switchToHttp: () => ({
      getRequest: () => ({
        id: requestId,
        method: 'POST',
        url: '/example',
      }),
      getResponse: () => ({
        status,
        getHeader,
      }),
    }),
  } as unknown as ArgumentsHost;

  return { host, status, json };
}

describe('AllExceptionsFilter', () => {
  const filter = new AllExceptionsFilter();

  it('formats HttpException into ApiErrorResponse with requestId', () => {
    const { host, status, json } = createMockHost('req-123');

    filter.catch(new BadRequestException('Invalid input'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const payload = ApiErrorResponseSchema.parse(json.mock.calls[0]?.[0]);
    expect(payload.statusCode).toBe(400);
    expect(payload.message).toBe('Invalid input');
    expect(payload.requestId).toBe('req-123');
  });

  it('formats RequestValidationException issues as path: message', async () => {
    const { host, status, json } = createMockHost('req-zod');
    const schema = z.object({
      title: z.string().min(1),
      tags: z.array(z.string()),
    });
    const result = await schema['~standard'].validate({
      title: '',
      tags: [1],
    });
    if (!result.issues) {
      throw new Error('Expected schema validation to fail');
    }

    filter.catch(new RequestValidationException(result.issues), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const payload = ApiErrorResponseSchema.parse(json.mock.calls[0]?.[0]);
    expect(payload.statusCode).toBe(400);
    expect(payload.message).toBe(
      result.issues
        .map((issue) => {
          const path = (issue.path ?? []).map((segment) =>
            String(typeof segment === 'object' ? segment.key : segment),
          );
          return `${path.join('.')}: ${issue.message}`;
        })
        .join('; '),
    );
    expect(payload.message).toMatch(/^title: .+; tags\.0: .+$/);
    expect(payload.requestId).toBe('req-zod');
  });

  it('masks unknown errors as 500 Internal server error', () => {
    const { host, status, json } = createMockHost('req-500');

    filter.catch(new Error('sensitive db stack trace'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const payload = ApiErrorResponseSchema.parse(json.mock.calls[0]?.[0]);
    expect(payload.statusCode).toBe(500);
    expect(payload.message).toBe('Internal server error');
    expect(payload.requestId).toBe('req-500');
  });
});
