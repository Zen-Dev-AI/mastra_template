import type { DocsRole } from '@repo/contracts/mastra';

/**
 * The docs assistant's model per role. Guests are anonymous public traffic,
 * so they get the cheap, fast model; signed-in staff get the stronger one.
 * Each step is priced from its own response model, so the spend cap
 * (DOCS_ASSISTANT_MAX_RUN_COST_USD) applies to both.
 */
export const DOCS_MODEL_BY_ROLE: Record<DocsRole, string> = {
  guest: 'anthropic/claude-haiku-5-5',
  employee: 'anthropic/claude-sonnet-5-5',
  admin: 'anthropic/claude-sonnet-5-5',
};

/** Whether a role gets the page-listing tool (the index's inventory). */
export function canListPages(role: DocsRole): boolean {
  return role !== 'guest';
}
