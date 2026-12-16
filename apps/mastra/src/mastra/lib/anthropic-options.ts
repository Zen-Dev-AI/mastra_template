/**
 * Provider options for Claude agents that use Mastra memory.
 *
 * Claude Haiku 5.5 (like the other current models) binds each thinking block
 * to the exact conversation that produced it. Mastra memory rewrites earlier
 * history: working memory hides its update tool calls and refreshes the
 * system prompt, and observational memory replaces old messages with
 * observations. Replaying a thinking block after such an edit fails with a
 * 400 ("The block is bound to a different conversation").
 *
 * `drop_block` tells the API to drop a stale thinking block instead of
 * rejecting the request. The earlier reasoning is lost, the conversation
 * itself is not. The provider adds the required
 * `thinking-binding-controls-2026-08-01` beta header itself.
 */
export const memorySafeAnthropicOptions = {
  anthropic: {
    thinking: {
      type: 'adaptive',
      blockBinding: { prefixMismatchBehavior: 'drop_block' },
    },
  },
} as const;
