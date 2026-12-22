# Thinking blocks and Mastra memory

Every Claude agent in `apps/mastra` passes `memorySafeAnthropicOptions` ([anthropic-options.ts](../apps/mastra/src/mastra/lib/anthropic-options.ts)) as its provider options. Without it, the second message in a memory thread could fail. This page explains why, what the option costs, and when you need it.

```ts
export const memorySafeAnthropicOptions = {
  anthropic: {
    thinking: {
      type: 'adaptive',
      blockBinding: { prefixMismatchBehavior: 'drop_block' },
    },
  },
} as const;
```

## The background: thinking blocks are bound to their conversation

Current Claude models (Haiku 5.5, Sonnet 5.5, Opus 5.5 and others) use **preserved thinking**:

- When the model thinks, the response contains a `thinking` block with a `signature`.
- The signature records the conversation that produced the block: the `system` prompt, the set of `tools`, every message before the block, and the model.
- On the next turn you send the history back, thinking blocks included, so the model can read its earlier reasoning.
- The API recomputes that record from what you sent and checks that it matches. If anything before the block changed, the block is **stale**.

A client that only appends to the history never notices this. A client that **rewrites earlier turns** between requests breaks the check.

## The problem: Mastra memory rewrites earlier turns

Mastra memory works by changing what the model sees on each request, which is exactly what the check forbids:

| Memory feature                                                                             | What it changes                                                                                                              | Agents           |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Working memory                                                                             | Injects the profile into the **system prompt** and rewrites it after each update; hides its `updateWorkingMemory` tool calls | `learning-coach` |
| Observational memory                                                                       | Replaces old messages with compressed observations                                                                           | `agent`          |
| `ToolCallFilter` ([memory processors](./memory-processors.md))                             | Removes old `web_fetch` / `web_search` results                                                                               | `agent`          |
| `TokenLimiterProcessor`                                                                    | Drops the oldest messages once the prompt is over budget                                                                     | `agent`          |
| `RecallUserMemory`, `HideHistoryAboveRole` ([memory across runs](./memory-across-runs.md)) | Adds the user's memory to the system prompt; drops earlier turns above the caller's role                                     | `docs-assistant` |

So on turn 2, the thinking block from turn 1 comes back with a different system prompt or different earlier messages in front of it.

**The symptom:** with nothing set, the API may reject the request:

```
400 Invalid signature in thinking block ... bound to a different conversation
```

On Haiku 5.5 the API "might or might not" return this 400 when the option is unset (Anthropic's wording), so the bug can look intermittent. Here it was consistent: the second message in any `learning-coach` thread failed.

## The fix: `drop_block`

`prefixMismatchBehavior: 'drop_block'` (sent as `block_binding.prefix_mismatch_behavior`) tells the API: when a replayed thinking block no longer matches its conversation, **drop that block and continue** instead of returning 400. Mastra's Anthropic provider adds the required `thinking-binding-controls-2026-08-01` beta header itself.

What you get:

- The request succeeds, with the full conversation history (the messages, as memory rewrote them).
- The API reports what it dropped in the response, as `input_transformations` entries of type `thinking_dropped` with reason `prefix_binding_mismatch`.

What it costs:

- **The model loses its earlier reasoning** after the edit point. It still sees every message, just not how it thought about them.
- Dropped blocks aren't billed, but the model may re-create the reasoning it can no longer read, which can mean more output tokens.
- It hides the break. Anthropic calls `drop_block` a stopgap, not a fix: it trades a visible error for a silent loss of reasoning.

For this project that trade is fine. Memory exists to carry the **facts** of a conversation (the profile, the observations), and those survive. The earlier reasoning is what Mastra's memory design gives up.

## When you need it

- **Any Claude agent with Mastra memory, or with processors that rewrite earlier turns:** required. Today that's `agent`, `learning-coach` and `docs-assistant`.
- **Agents without memory** (`docs-baseline`): its history is never rewritten between requests, so it doesn't strictly need it. It uses it anyway so every Claude agent behaves the same, and so adding memory or a history-rewriting processor later can't bring the 400 back.
- **New Claude agents:** pass `memorySafeAnthropicOptions` in `defaultOptions.providerOptions`. If an agent needs other Anthropic options too, merge them into this object; don't replace it.

## The real fix, if reasoning across turns ever matters

`drop_block` keeps requests working; it doesn't keep the reasoning. Keeping the reasoning would need an **append-only** history: never change the system prompt, tools or earlier messages once sent, and add new information as new messages instead. Mastra's working memory (a refreshed system prompt) and observational memory (replaced messages) are built the other way, so this would mean not using them in their current form.

The same edits also restart Anthropic's **prompt cache**, which matches only an unchanged prefix. The [memory processors page](./memory-processors.md) explains how this project keeps those edits rare. Fewer edits help both.

## How to check it's working

1. Start the dev server and open the `learning-coach` agent in Studio (http://localhost:4111).
2. Send two messages in the same thread, e.g. "Hi, I'm Samira" and then "What's my name?".
3. The second reply should arrive normally. To see the original failure, remove `providerOptions` from the agent temporarily: the second message may then fail with the 400 above.
