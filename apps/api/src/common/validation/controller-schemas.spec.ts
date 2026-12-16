import { readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
// Nest's own metadata keys. If they move, the "flags a param" test fails, so
// this check can't pass silently by finding no params at all.
import {
  CONTROLLER_WATERMARK,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import { z } from 'zod';

/**
 * `StandardSchemaValidationPipe` only validates a param whose decorator names
 * a `schema`; a bare `@Body() body: CreateItem` reaches the handler unchecked.
 * This finds every `@Body`/`@Query`/`@Param` with neither a schema nor a
 * param-level pipe (such as `ParseUUIDPipe`).
 */
const CHECKED_PARAM_TYPES = new Map<number, string>([
  [RouteParamtypes.BODY, '@Body'],
  [RouteParamtypes.QUERY, '@Query'],
  [RouteParamtypes.PARAM, '@Param'],
]);

interface RouteArg {
  index: number;
  data?: unknown;
  pipes?: unknown[];
  schema?: unknown;
}

function findParamsWithoutSchema(controller: Function): string[] {
  const prototype = controller.prototype as object;
  const missing: string[] = [];
  for (const method of Object.getOwnPropertyNames(prototype)) {
    if (method === 'constructor') {
      continue;
    }
    const args = (Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      controller,
      method,
    ) ?? {}) as Record<string, RouteArg>;
    const entries = Object.entries(args).sort(
      ([, a], [, b]) => a.index - b.index,
    );
    for (const [key, arg] of entries) {
      const decorator = CHECKED_PARAM_TYPES.get(Number(key.split(':')[0]));
      if (!decorator || arg.schema || (arg.pipes?.length ?? 0) > 0) {
        continue;
      }
      const data = arg.data === undefined ? '' : JSON.stringify(arg.data);
      missing.push(
        `${controller.name}.${method}() param ${arg.index}: ${decorator}(${data}) has no schema`,
      );
    }
  }
  return missing;
}

async function loadControllers(): Promise<Function[]> {
  const srcDir = fileURLToPath(new URL('../../', import.meta.url));
  const files = readdirSync(srcDir, {
    recursive: true,
    encoding: 'utf8',
  }).filter((file) => file.endsWith('.controller.ts'));
  const controllers: Function[] = [];
  for (const file of files) {
    const module = (await import(
      pathToFileURL(`${srcDir}/${file}`).href
    )) as Record<string, unknown>;
    for (const value of Object.values(module)) {
      if (
        typeof value === 'function' &&
        Reflect.getMetadata(CONTROLLER_WATERMARK, value) === true
      ) {
        controllers.push(value);
      }
    }
  }
  return controllers;
}

describe('controller param schemas', () => {
  it('finds the controllers under src', async () => {
    const names = (await loadControllers()).map((c) => c.name);
    expect(names).toContain('HealthController');
  });

  it('gives every @Body, @Query and @Param a schema', async () => {
    const missing = (await loadControllers()).flatMap(findParamsWithoutSchema);
    expect(missing).toEqual([]);
  });

  it('flags a param with no schema and accepts schemas and param pipes', () => {
    @Controller('check')
    class CheckController {
      @Post()
      create(@Body() _body: unknown, @Query('page') _page: string) {}

      @Get(':id')
      findOne(
        @Param('id', ParseUUIDPipe) _id: string,
        @Query({ schema: z.object({ q: z.string() }) }) _query: unknown,
      ) {}
    }

    expect(findParamsWithoutSchema(CheckController)).toEqual([
      'CheckController.create() param 0: @Body() has no schema',
      'CheckController.create() param 1: @Query("page") has no schema',
    ]);
  });
});
