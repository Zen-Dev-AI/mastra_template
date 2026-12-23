# `user-memory/`

What the docs assistant remembers about a person between conversations: how they like answers, what they're interested in, and corrections they've made. The user can see its effect, and can have it deleted by asking.

## Files

| File               | What it does                                                        |
| ------------------ | ------------------------------------------------------------------- |
| `schema.ts`        | The shape of a record, versions 1 and 2, and the size limits        |
| `tools.ts`         | The three tools the model can call: save, correct, forget           |
| `guard.ts`         | Checks text before it's stored                                      |
| `writes.ts`        | Applies a change to a record                                        |
| `policy.ts`        | Which items a role may recall, and how they're worded in the prompt |
| `processors.ts`    | Puts memory into the prompt; hides old turns the role may not read  |
| `store.ts`         | Reads and writes the row in Postgres                                |
| `migrate.ts`       | Upgrades one record from an old version                             |
| `migrate-all.ts`   | Upgrades every record (used by the `migrate-user-memory` workflow)  |
| `test-fixtures.ts` | An in-memory store for the tests                                    |

## Data flow

```text
WRITE   "keep it short from now on"
          → model calls save-user-preferences
          → guard: patterns (free) → PII detector → injection detector
          → label it with the writer's highest clearance
          → locked update of the row  docs-assistant:<user id>

READ    next question, in any thread
          → load the row (upgrade it if it's an old version)
          → drop items above today's role
          → add a <user_memory> system message

        and before every model call
          → drop earlier turns whose searches found pages above today's role
```

## Key code

### An item is as secret as its writer could see

From `policy.ts`:

```ts
const clearance = ROLE_CLEARANCE[role];
const highest = clearance.at(-1);
```

An admin reads a confidential page and says "no, the limit is 40". That sentence now holds confidential content, but nothing in it says so. The code can't trace where a sentence came from, so it assumes the most sensitive thing the writer could have read. Hiding too much is the safe mistake.

### Checked again on every read

```ts
    interests: memory.interests.filter((interest) =>
      cleared.has(interest.classification),
    ),
```

The filter uses the role of the **current** request. Someone who loses admin access stops seeing what they saved as an admin, with no clean-up job to run.

### Two writers, no lost updates

From `store.ts`:

```ts
if (memory.supportsAtomicWorkingMemoryMerge) {
  await memory.mergeResourceWorkingMemory({ resourceId, merge: change });
  return;
}
```

With a plain read-then-write, two tabs could both read the old record, and the second save would erase the first one's change. Here `change` is a function that runs while the row is locked. The same trick makes migration safe: whether to upgrade is decided again inside the lock.

## Not obvious from the code

- **Stored text is a standing instruction.** Memory goes into the system prompt of every later run. An injection in a chat message affects one conversation; one saved to memory affects all of them. That's why writes are checked harder than questions.
- **Block, don't mask.** The question's PII is replaced with `[EMAIL]`. "Contact me at [EMAIL]" is useless as a memory, so a flagged item isn't saved at all, and the tool tells the model why.
- **Patterns first, models second.** The regular expressions are free and work when the provider is down. The model-backed detectors catch what a pattern can't.
- **A correction isn't a source.** "Style" corrections are applied. "Fact" corrections are shown to the model as unverified claims, and it must still search. Otherwise a user could teach the assistant something false and get it back with confidence.
- **Chat history is memory too.** A thread started as an admin contains the passages it found. `HideHistoryAboveRole` removes those whole turns, answer included, because the answer repeats what the passages said.
- **It runs before every model call, while recall runs once.** Recall adds text at the start of a run. Hiding has to act on the final prompt, after memory has put the history back in.
- **Settings have no classification; free text does.** `answerLength: 'short'` can't leak anything. Version 2 of the schema separates the two, so adding a new setting makes you decide which kind it is.
- **Two agents share one row unless you prevent it.** Mastra stores this by user id only. The learning coach already uses that row, so ours has the prefix `docs-assistant:`.
- **Migration happens twice, on purpose.** A record is upgraded when its user comes back, and the workflow upgrades the rest. Upgrading is a pure function, so running it again changes nothing.
- **A broken record is treated as empty, not deleted.** The user gets a normal answer, and the row stays for someone to look at until the next save replaces it.
- **"Forget me" is honest.** It clears the record but not the chat messages, and the tool returns a note telling the model to say so.
- **The caps matter.** At most 10 topics and 20 corrections. Memory is paid for in tokens on every question.

## Try it

On the web app's Docs page, say "From now on, two sentences and no code". Start a new conversation and ask anything: the answer follows it. Then ask it to forget what it knows about you.

`pnpm eval` runs this against real models. The unit tests use the in-memory store, so they need neither Postgres nor a model.

## Related

- [Memory across runs](../../../../../docs/memory-across-runs.md), including how to add version 3.
- [Lesson 8](../../../../../docs/lessons-learned.md#8-resource-working-memory-is-one-row-per-user-for-every-agent) on the shared row.
