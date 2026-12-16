import {
  type InputProcessor,
  TokenLimiterProcessor,
  ToolCallFilter,
} from '@mastra/core/processors';

/**
 * Prompt budget for the chat agent, in estimated tokens. Haiku 5.5 bills
 * prompts over 100K tokens at a higher rate, so the budget stays under
 * that with room for the estimate's error. Observational memory already
 * compresses old history; this is the hard ceiling behind it.
 */
export const CHAT_PROMPT_TOKEN_LIMIT = 80_000;

/**
 * Tools whose raw results are only worth sending once: whole web pages and
 * search result lists. Later turns see the model's own answer about them.
 */
export const BULKY_HISTORY_TOOLS = ['web_fetch', 'web_search'] as const;

/**
 * Prompt processors for an agent with long-lived memory.
 *
 * Order matters: the filter removes old tool results first, then the
 * limiter measures what is left and trims the oldest messages to fit.
 *
 * PROMPT CACHING: both processors rewrite the prompt prefix, and Anthropic's
 * cache only matches an unchanged prefix. Each time the filter removes a
 * tool result, or the limiter drops a message from the start of the
 * history, every cached token after that point is invalid. The next request
 * pays full price to write the cache again. To keep that rare:
 * - ToolCallFilter only touches earlier turns (no `filterAfterToolSteps`),
 *   so the prompt within one agent loop stays stable from step to step.
 * - `contiguous` trimming drops whole messages from the front and never
 *   leaves gaps in the middle, so the rest of the history keeps its order.
 * - The limit sits well above a normal conversation, so trimming is the
 *   exception rather than something that happens on every turn.
 */
export function memoryPromptProcessors(): InputProcessor[] {
  return [
    new ToolCallFilter({
      exclude: [...BULKY_HISTORY_TOOLS],
      // Keep a compact text version of each removed result, if the tool
      // defines one, instead of dropping it without a trace.
      preserveModelOutput: true,
    }),
    new TokenLimiterProcessor({
      limit: CHAT_PROMPT_TOKEN_LIMIT,
      trimMode: 'contiguous',
    }),
  ];
}
