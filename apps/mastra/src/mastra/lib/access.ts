import {
  type Classification,
  type DocsRole,
  DocsRoleSchema,
} from '@repo/contracts/mastra';
import { z } from 'zod';

/** What each role may retrieve. Anything not listed is filtered out. */
export const ROLE_CLEARANCE: Record<DocsRole, readonly Classification[]> = {
  guest: ['public'],
  employee: ['public', 'internal'],
  admin: ['public', 'internal', 'confidential'],
};

/** The role a request gets when its context sets none: least privilege. */
export const DEFAULT_ROLE: DocsRole = 'guest';

/** Request-context key that carries the role. */
export const ROLE_CONTEXT_KEY = 'role';

/**
 * The request context the docs tools accept. Mastra validates it before
 * the tool runs, so an unknown role fails the call instead of being
 * guessed at.
 */
export const DocsRequestContextSchema = z.object({
  [ROLE_CONTEXT_KEY]: DocsRoleSchema.optional(),
});

/** The role a request context grants (missing means DEFAULT_ROLE). */
export function roleFrom(
  requestContext: { get(key: string): unknown } | undefined,
): DocsRole {
  const parsed = DocsRoleSchema.safeParse(
    requestContext?.get(ROLE_CONTEXT_KEY),
  );
  return parsed.success ? parsed.data : DEFAULT_ROLE;
}

/**
 * The vector-store filter that limits a search to what the role may see.
 * Chunks without a classification (ingested before governance) match no
 * role, so they stay hidden until re-ingested.
 */
export function accessFilterFor(role: DocsRole) {
  return { classification: { $in: [...ROLE_CLEARANCE[role]] } };
}
