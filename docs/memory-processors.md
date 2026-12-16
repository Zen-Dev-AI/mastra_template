# Memory processors: keeping long chats small

The general chat agent (`agents/agent.ts`) keeps every thread in memory and fetches whole web pages. Without limits, each new turn would resend every old page. Two Mastra processors shrink the prompt after memory has loaded the history (`apps/mastra/src/mastra/lib/memory-processors.ts`):

| Processor                                         | What it does here                                                                                                                                                                             |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ToolCallFilter`                                  | Removes earlier turns' `web_fetch` and `web_search` calls and their raw results from the prompt. Other tools (`ask_user`, schedules) stay. Storage and the UI keep everything.                |
| `TokenLimiterProcessor` (formerly `TokenLimiter`) | Caps the prompt at `CHAT_PROMPT_TOKEN_LIMIT` (80,000 estimated tokens) by dropping the oldest messages (`trimMode: 'contiguous'`). Haiku 5.5 bills prompts over 100K tokens at a higher rate. |

They run in that order. Mastra's memory processors (message history, observational memory) run first, so these see the full loaded history. Observational memory already compresses old messages into observations; the limiter is the hard ceiling behind it.

Measured on a two-turn thread (fetch a page, then ask a follow-up about it): turn 2 sent about 14K input tokens instead of about 73K.

## Prompt caching

Both processors rewrite the start of the prompt, and Anthropic's prompt cache only matches an unchanged prefix. When the filter removes a result, or the limiter drops a message, every cached token after that point is invalid. The next request pays to write the cache again. The setup keeps this rare:

- `ToolCallFilter` only filters earlier turns (no `filterAfterToolSteps`), so within one agent loop the prompt is stable from step to step.
- `contiguous` trimming drops whole messages from the front and never leaves gaps.
- The token limit is well above a normal conversation, so trimming is the exception.

The same comment is in the code, next to the processors.

## A side effect to know about

In the first live test, the model saw its earlier answer about a page but no trace of having fetched it. It concluded the earlier answer was made up and fetched the page again, which cost more than the filter saved. `preserveModelOutput: true` can't help here, because the built-in `web_fetch` defines no compact model output. The fix is one line in the agent's instructions: raw results of earlier fetches are removed, so it should trust its earlier replies. With that line, the follow-up was answered without a second fetch.

## Tests

`lib/memory-processors.spec.ts` runs a real `Agent` on Mastra's mock model (`@mastra/core/test-utils/llm-mock`) and checks the prompt the model receives:

- An old `web_fetch` result is removed and other tools are kept.
- A control run without processors still sends it.
- The limiter drops the oldest message once the prompt is over its limit.

Both processors also rewrite earlier turns, which invalidates Claude's earlier thinking blocks. See [Thinking blocks and memory](./thinking-blocks-and-memory.md) for why that doesn't fail the request.
