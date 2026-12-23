# `agents/`

An agent is a model in a loop: it reads the conversation, then either calls a tool or answers. If it calls a tool, the result is added to the conversation and it goes again. These files are mostly settings for that loop.

## Files

| File                      | Agent            | What it shows                                                      |
| ------------------------- | ---------------- | ------------------------------------------------------------------ |
| `summarizer-agent.ts`     | `summarizer`     | The minimum: instructions and a model. No tools, no memory         |
| `docs-baseline-agent.ts`  | `docs-baseline`  | The docs assistant without search, to measure what search adds     |
| `learning-coach-agent.ts` | `learning-coach` | Memory that follows the user between chats, and one vetted tool    |
| `agent.ts`                | `agent`          | A general chat agent: files, commands, web, schedules, long memory |
| `docs-assistant-agent.ts` | `docs-assistant` | The full setup: roles, search, guards, memory, scoring, metrics    |

`docs-assistant-agent.ts` also defines the tools `search-docs` and `list-docs-pages`.

## Data flow: the docs assistant

```text
request + requestContext { role }
   │   unknown role → HTTP 400, no model call
   ▼
role picks    model:  guest → Haiku            staff → Sonnet
              tools:  search + memory tools    staff also get list-docs-pages
   ▼
guards → recall this user's memory → offer UI components (AG-UI requests only)
   ▼
loop: model ⇄ tools
   ▼
mask PII → tag the outcome → stream
```

## Key code

### Settings that depend on who is asking

From `docs-assistant-agent.ts`:

```ts
  model: ({ requestContext }) =>
    chooseModel(DOCS_MODEL_BY_ROLE[roleFrom(requestContext)]),
```

`model`, `tools` and `instructions` can be functions, which Mastra calls on every request. One agent serves every role. A guest isn't told "don't use the page list": their request simply doesn't include that tool.

### A profile that follows the user

From `learning-coach-agent.ts`:

```ts
      workingMemory: {
        enabled: true,
        scope: 'resource',
        schema: learnerProfileSchema,
      },
```

`scope: 'resource'` ties the profile to the user, so a new chat already knows it. The model updates it through a tool that Mastra adds. Updates are merged, so it only sends the fields that changed.

### The order of the processors

From `docs-assistant-agent.ts`:

```ts
  inputProcessors: [
    ...docsAssistantInputGuards,
    new RecallUserMemory(),
    new HideHistoryAboveRole(),
    new OfferGenerativeUi(),
  ],
```

The guards come first, so a blocked question never loads the user's memory.

## Kinds of memory

| Kind                 | Holds                              | Lives as long as | Used by               |
| -------------------- | ---------------------------------- | ---------------- | --------------------- |
| Message history      | The messages themselves            | The thread       | All three chat agents |
| Working memory       | A small profile the model keeps    | The user         | `learning-coach`      |
| Observational memory | Old messages compressed into notes | The thread       | `agent`               |
| User memory (ours)   | Preferences and corrections        | The user         | `docs-assistant`      |

The docs assistant has its own version because Mastra's working memory can't filter by role. See [`user-memory/`](../user-memory/README.md).

## Not obvious from the code

- **The model has no memory.** Every request sends the whole conversation again. "Memory" means code that decides what to put back in the prompt.
- **`maxSteps` is a safety limit, not a target.** Each step is a model call that resends everything so far, so a looping agent costs more with every step. The docs assistant stops at 10. The chat agent allows 100, because building something takes many small steps.
- **The tool description is part of the prompt.** It's how the model decides when to call the tool and what to put in each field. If an agent uses a tool badly, start with the description.
- **Instructions guide; code enforces.** "Always search before answering" is an instruction, and an [eval](../evals/README.md) checks that it's followed. "Guests only see public pages" is a database filter. Know which kind each rule is.
- **The chat agent's commands run on your machine, so a person approves each one.** Despite its name, `LocalSandbox` isolates nothing unless you set `isolation`. Mastra also runs workspace tools unasked unless you set `requireApproval: true`, which this agent does for commands and for deleting files. Writing files isn't gated. The approval covers the command as shown, not everything it goes on to do.
- **Approval pauses the run; it doesn't end it.** The run is saved in Postgres, so you can answer after a reload or a restart. The web chat holds new messages until you answer. A scheduled run waits the same way, and its prompt shows up when you open that chat.
- **Where its files go.** `workspace` is a relative path, so under `mastra dev` it's `src/mastra/public/workspace`, and after a build it's `.mastra/output/workspace`.
- **`autoResumeSuspendedTools`** lets the user answer a paused tool, such as `ask_user`, with an ordinary chat message. It never approves a command: that takes an explicit yes.
- **The chat agent is told that its old web results are gone.** A processor removes them to save tokens. Before that line was in the instructions, the model saw its own earlier answer with no source, decided it was invented, and fetched the page again.
- **A baseline is an experiment, not a feature.** `docs-baseline` shows which questions the model answers well without any docs, so you know what retrieval is worth.
- **Agents that only do one job are easier to trust.** The summarizer reads untrusted pages but has no tools, so an injected instruction has nothing to act with.

## Try it

In Studio (http://localhost:4111), open Docs Assistant and pick a role from the request context presets. Ask "Which pages can you search?" as a guest, then as an employee: only the employee's run has the tool to list them.

## Related

- [`guardrails/`](../guardrails/README.md) and [`lib/`](../lib/README.md), which the docs assistant is assembled from.
- [Dynamic agents](../../../../../docs/dynamic-agents.md), [Thinking blocks and memory](../../../../../docs/thinking-blocks-and-memory.md).
