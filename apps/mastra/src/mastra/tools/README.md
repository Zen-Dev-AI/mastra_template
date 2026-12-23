# `tools/`

A tool is a function the model can ask for. The model never runs it: it returns a name and arguments, Mastra checks the arguments and calls the function, and the result goes back to the model.

Only the chat agent's schedule tools are here. The other tools sit next to the code they belong to:

| Tool                                                               | Where                                                                 | Who has it     |
| ------------------------------------------------------------------ | --------------------------------------------------------------------- | -------------- |
| `start_schedule`, `stop_schedule`                                  | `schedule-tools.ts`                                                   | Chat agent     |
| `search-docs`, `list-docs-pages`                                   | [`agents/docs-assistant-agent.ts`](../agents/docs-assistant-agent.ts) | Docs assistant |
| `save-user-preferences`, `record-correction`, `forget-user-memory` | [`user-memory/tools.ts`](../user-memory/tools.ts)                     | Docs assistant |
| `fetch-web-page`                                                   | [`mcp/vetted-fetch.ts`](../mcp/vetted-fetch.ts)                       | Learning coach |

## Data flow

```text
"Tell me the price every minute"
   → model asks for start_schedule { schedule: "* * * * *", prompt: "..." }
   → Zod checks the arguments
   → execute saves a schedule, tied to this thread and user
   → every minute, Mastra runs the agent with that prompt in the same thread
   → "stop" → model asks for stop_schedule { scheduleId }  → paused, not deleted
```

## Key code

From `schedule-tools.ts`:

```ts
  execute: async ({ schedule, prompt }, { mastra, agent }) => {
    if (!agent?.threadId || !agent.resourceId) {
      throw new Error(
        'A threadId and resourceId are required to create a schedule.',
      );
    }
```

There are two sources of input. The first argument is what the **model** wrote. The second is the **context**, supplied by the server: the `mastra` instance, the current thread and user, the request context and the tracing context.

Keep identity in the second one. If `resourceId` were in the `inputSchema`, the model could fill in someone else's.

## Not obvious from the code

- **`.describe()` is prompt text.** The schema and descriptions are sent with every request. "Cron expression for when to run" is what makes the model write `0 9 * * *` and not "9am daily".
- **A thrown error isn't a crash.** The model sees the message as the tool's result and can try again or explain. Write errors for that reader: say what was wrong and what is allowed.
- **That also makes loops possible.** A tool that always fails would be called until `maxSteps`. The docs assistant has a [guard](../guardrails/README.md) for this; the chat agent doesn't.
- **A schedule keeps spending money.** `* * * * *` is 1,440 model runs a day, whether or not anyone is reading them. Nothing here limits how often one may run.
- **The model has to remember the id.** `stop_schedule` needs the `scheduleId` that `start_schedule` returned, so stopping works best in the chat that started it.
- **`agentId` is fixed to `'agent'`.** Given to another agent, these tools would still schedule the chat agent.
- **The registry key can differ from the tool's `id`.** `saveUserPreferencesTool` is the key and `save-user-preferences` the id. Stored tool calls use the key, which is why the metrics and scorers look for that name.
- **Fewer tools work better.** Every one costs tokens in each request and is another chance to pick wrongly. The docs assistant gives guests one search tool, not one per topic.

## Try it

In Studio, ask the Agent to "say hello every minute". Wait for a message or two, then tell it to stop.

## Related

- [`agents/`](../agents/README.md): the loop that calls these.
