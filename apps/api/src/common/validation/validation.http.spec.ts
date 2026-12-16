import {
  Body,
  Controller,
  Get,
  type INestApplication,
  Param,
  Post,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApiErrorResponseSchema } from '@repo/contracts/errors';
import { z } from 'zod';
import { GLOBAL_PROVIDERS } from '../global-providers.js';

const ITEM_ID = '5f0c8c1e-8a5e-4a43-9b8e-2f6f1d1b8a10';

const CreateItemSchema = z.object({
  title: z.string().min(1),
  tags: z.array(z.string()).default([]),
});
type CreateItem = z.infer<typeof CreateItemSchema>;

const ListItemsQuerySchema = z.object({
  limit: z.coerce.number().int().positive(),
});
type ListItemsQuery = z.infer<typeof ListItemsQuerySchema>;

const ItemSchema = z.object({ id: z.uuid(), title: z.string() });

@Controller('items')
class ItemsController {
  @Post()
  @SerializeOptions({ schema: ItemSchema })
  create(@Body({ schema: CreateItemSchema }) body: CreateItem) {
    // `internalNote` is not in ItemSchema, so the response must drop it.
    return { id: ITEM_ID, title: body.title, internalNote: 'secret' };
  }

  @Post('echo')
  echo(@Body({ schema: CreateItemSchema }) body: CreateItem) {
    return body;
  }

  @Get()
  list(@Query({ schema: ListItemsQuerySchema }) query: ListItemsQuery) {
    return { limit: query.limit, limitType: typeof query.limit };
  }

  @Get(':id')
  findOne(@Param('id', { schema: z.uuid() }) id: string) {
    return { id };
  }
}

/**
 * The 400 message the API has always returned: `AllExceptionsFilter` took the
 * request's `ZodError` and joined its issues as `path: message` with `; `.
 * The native pipe must give the same body.
 */
function legacyValidationMessage(schema: z.ZodType, input: unknown): string {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    throw new Error('Expected the input to fail the schema');
  }
  return parsed.error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join('.')}: ${issue.message}`
        : issue.message,
    )
    .join('; ');
}

describe('global validation and serialization (HTTP)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ItemsController],
      providers: GLOBAL_PROVIDERS,
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Checks the 400 `ApiErrorResponse` shape and returns its message. */
  async function validationErrorMessage(response: Response): Promise<string> {
    expect(response.status).toBe(400);
    const body: unknown = await response.json();
    expect(Object.keys(body as object).sort()).toEqual([
      'message',
      'statusCode',
      'timestamp',
    ]);
    const payload = ApiErrorResponseSchema.parse(body);
    expect(payload.statusCode).toBe(400);
    return payload.message;
  }

  it('rejects an invalid body with the same 400 body as before', async () => {
    const input = { title: '', tags: ['ok', 7] };

    const response = await fetch(`${baseUrl}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });

    expect(await validationErrorMessage(response)).toBe(
      legacyValidationMessage(CreateItemSchema, input),
    );
  });

  it('rejects an invalid query with the same 400 body as before', async () => {
    const response = await fetch(`${baseUrl}/items?limit=abc`);

    expect(await validationErrorMessage(response)).toBe(
      legacyValidationMessage(ListItemsQuerySchema, { limit: 'abc' }),
    );
  });

  it('rejects an invalid route param with a 400', async () => {
    const response = await fetch(`${baseUrl}/items/not-a-uuid`);

    expect(await validationErrorMessage(response)).toBe(
      legacyValidationMessage(z.uuid(), 'not-a-uuid'),
    );
  });

  it('passes the parsed value (defaults, coercion) to the handler', async () => {
    const echo = await fetch(`${baseUrl}/items/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Buy milk' }),
    });
    expect(await echo.json()).toEqual({ title: 'Buy milk', tags: [] });

    const list = await fetch(`${baseUrl}/items?limit=5`);
    expect(await list.json()).toEqual({ limit: 5, limitType: 'number' });
  });

  it('strips response fields the @SerializeOptions schema does not list', async () => {
    const response = await fetch(`${baseUrl}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Buy milk' }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: ITEM_ID, title: 'Buy milk' });
  });
});
