# Memory across runs: the docs assistant

The docs assistant remembers each user across conversations: how they like answers, what they are interested in, and corrections they gave. What it may remember, and what it may recall, depends on the user's role. The code is in `apps/mastra/src/mastra/user-memory/`.

| File             | What it holds                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `schema.ts`      | The versioned record (v1, v2), the caps, the current version                             |
| `migrate.ts`     | `readStoredUserMemory()`: parse any known version, upgrade it (pure, idempotent)         |
| `store.ts`       | Where records live, atomic updates, `migrateStoredUserMemory()` (in place)               |
| `policy.ts`      | Role rules: the tag a write gets, what a role may recall, the recalled system message    |
| `guard.ts`       | The write check: a regex screen, then the PII and injection detectors                    |
| `writes.ts`      | `savePreferences`, `recordCorrection`, `forgetUserMemory`                                |
| `tools.ts`       | The three agent tools                                                                    |
| `processors.ts`  | `RecallUserMemory` (adds memory to a run) and `HideHistoryAboveRole` (filters old turns) |
| `migrate-all.ts` | The batch migration behind the `migrate-user-memory` workflow                            |

## Two kinds of memory

| Memory          | Scope                  | Where                                                | Written by               |
| --------------- | ---------------------- | ---------------------------------------------------- | ------------------------ |
| Message history | one thread             | `mastra_messages` (Mastra's `Memory`, 32K tokens)    | Mastra, every turn       |
| User memory     | one user, every thread | `mastra_resources`, resource `docs-assistant:<user>` | the agent's memory tools |

Every call passes `memory: { thread, resource }`. The web app's chat sends the browser's user id as the resource, so the Docs Assistant tab now keeps threads like the other agents.

### Why not Mastra's working memory

Mastra's working memory (what the learning coach uses) is the obvious fit, and the record is stored in the same column. Three things rule out its agent-facing part here:

1. **Recall can't see the role.** Mastra's `WorkingMemory` processor injects the whole record into the system prompt. Its instruction hooks get the template and the data, but not the request context, so it can't hide items above the caller's role.
2. **Writes can't be guarded.** The agent writes with Mastra's `updateWorkingMemory` tool, which merges whatever the model sends. There is no hook to run the PII and injection detectors on it first.
3. **The row is shared.** Resource-scoped working memory is one row per resource id. The browser sends the same user id to every agent, so the coach's learner profile and the docs assistant's record would overwrite each other.

So the agent's `Memory` has `workingMemory: { enabled: false }`, and the record is read and written by this feature's own code, under the resource id `docs-assistant:<user>`. Storage still goes through Mastra's memory domain (`getResourceById`, `mergeResourceWorkingMemory`), so it is in the same table, Studio can show it, and `@mastra/pg` merges it atomically under a row lock.

## What may be stored

| Stored                                                   | Never stored                                                                            |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Answer length (`short`, `medium`, `detailed`)            | Document passages or answers (multi-line text and code blocks are rejected)             |
| Answer format (`prose`, `bullets`, `steps`)              | PII: emails, phone numbers, cards, SSNs                                                 |
| Up to 10 topics of interest (60 characters each)         | Secrets: API keys, tokens, `password=…`, URLs with credentials                          |
| Up to 20 corrections, one sentence each (280 characters) | Instructions aimed at the assistant (the injection detector)                            |
| The classification each free-text item was written under | One-off requests ("explain this one in detail") — the instructions say not to save them |

The caps are in the Zod schema, so the store refuses anything bigger even if the model sends it.

The two settings are coarse on purpose, so an exact wish ("two sentences, no code") would be rounded to `short`. `save-user-preferences` therefore has a `styleDetail` field for whatever the settings can't express. It is stored as a `style` correction and recalled word for word.

Preferences are recalled as defaults. When the current question asks for something else (a table, steps, code, more detail), that answer follows the question.

A user can ask the assistant to forget them (`forget-user-memory`). That empties this record only. Message history stays, and the tool result tells the agent to say so.

### Writes are guarded

Memory goes back into the system prompt of every later run, so a stored item is a standing input. Every free-text value goes through `createMemoryWriteCheck` before it is stored:

1. **A regex screen** (`screenMemoryText`), no model call: the PII patterns plus secrets, credential URLs and pasted text. It works when the provider is down.
2. **The PII detector**, the docs assistant's own `piiRedaction` options with `strategy: 'block'` instead of redact: a half-redacted memory item is useless, so a flagged item is simply not stored.
3. **The prompt-injection detector**, the same one that checks questions. A stored "ignore your rules" would otherwise steer every future answer.

Both detectors use `errorStrategy: 'strict'` ([lesson 3](./lessons-learned.md#3-model-backed-guards-fail-open-by-default)): if a guard's model fails, the write is rejected. The tool then returns `{ saved: false, reason }` instead of throwing, and the instructions tell the agent to say it didn't remember and why.

## Corrections

`record-correction` stores a correction in a structured form:

```ts
{ id, kind: 'style' | 'fact', statement, classification, recordedAt }
```

- **`style`** is about how to answer ("shorter please", "no code"). Recall lists these under "apply these".
- **`fact`** is a claim about the docs ("that's wrong, it's X").

### The rule: memory never beats the sources

A fact correction is the user's claim, not evidence. Recall frames it that way ("unverified, NOT sources"), and the instructions say:

- Search again for every question.
- If the passages agree with the claim, answer from the passages.
- If they disagree, answer from the passages and say plainly that the docs disagree with what the user said earlier.
- If they don't cover it, say the docs don't confirm it.

Otherwise a single wrong correction (or a deliberate one) would turn into a confident wrong answer in every later conversation, with no source behind it. The eval checks this case with a judge.

## Memory that depends on the role

The role is enforced twice: when an item is written, and every time memory is read.

**On write, every free-text item is tagged** with the highest classification the writer's role can read (`classificationForWrite`): `public` for a guest, `internal` for an employee, `confidential` for an admin. A topic or a correction may echo what the user just read, and the code can't tell which document that was, so it assumes the most sensitive one the writer could see. Enum preferences can't carry document text, so they have no tag.

**On read, recall filters by the role of the current request** (`recallableMemory`), not the role the item was written under. A user who was an admin and is now a guest stops seeing what they wrote as an admin.

**Message history is filtered too.** An admin thread replays the confidential passages it retrieved, and the answers built on them. `HideHistoryAboveRole` runs on every model call (`processLLMRequest`, the hook Mastra's `ToolCallFilter` uses). It drops each earlier turn (the question, the tool calls and results, and the answer) whose docs tool results include a page above the current role. So a downgraded guest can't get the content back by asking "what did you say earlier?". To make this possible, the search results now carry each passage's `classification`.

Both filters fail closed: an item, passage or page with no classification, or a tool result that can't be read, counts as above the role.

**What it costs:**

- An admin's harmless "shorter please" is hidden after a downgrade. Over-hiding is the safe direction.
- Dropping old turns rewrites the prompt prefix, which restarts the prompt cache and drops earlier thinking blocks ([`drop_block`](./thinking-blocks-and-memory.md)). It only happens when the role goes down mid-thread.
- The model loses the context of the dropped turns. It sees the thread continue without them.

## Schema versions and migration

Every record has a `schemaVersion`. The history:

| Version | Shape                                                                                                                      |
| ------- | -------------------------------------------------------------------------------------------------------------------------- |
| v1      | Flat: `answerLength`, `answerFormat`, `topics: [{ name, classification }]`, `corrections: [{ …, text }]`                   |
| v2      | `preferences: { answerLength, answerFormat }`, `interests: [{ topic, classification }]`, `corrections: [{ …, statement }]` |

v1 mixed the untagged enum settings and the tagged lists at the top level, which made it easy to add a setting without deciding its classification. v2 groups the settings and renames the lists. The change is lossless: every item keeps its classification, so the role filter still applies after migration.

### How a record is upgraded

`readStoredUserMemory(raw)` is pure. It parses the version, runs that version's step from `MIGRATIONS` (each step parses its own schema and returns the current one), and validates the result. It reports one of `empty`, `current`, `migrated` or `invalid`. Running it on its own output gives `current` and the same record, so it is idempotent by construction.

Records are migrated in place in three ways, all through the same atomic update:

1. **On recall.** When `RecallUserMemory` reads an old record, it writes it back upgraded. A user's record moves to v2 the first time they come back.
2. **On write.** Every write parses the stored record (upgrading it), applies the change and stores v2.
3. **In bulk.** The `migrate-user-memory` workflow lists every `docs-assistant:` resource (a read-only query on `mastra_resources`, since Mastra has no API to list resources) and migrates each. It returns `{ scanned, migrated, current, invalid, invalidUserIds }`. `dryRun: true` counts without writing.

Why it's safe to run twice, or while users are active:

- The upgrade is decided again inside the atomic update, so a record another process migrated in the meantime is left alone.
- Current, empty and invalid records are never written.
- An invalid record (not JSON, an unknown version, or one that fails its schema) recalls as empty and stays in storage for a person to look at. A later write by that user replaces it.

### Adding v3

1. Add `UserMemoryV3Schema`, point `UserMemorySchema` at it, and bump `USER_MEMORY_SCHEMA_VERSION`.
2. Add a `2` step to `MIGRATIONS`, and make the `1` step chain through it.
3. Add old-to-new and run-twice tests for the new step in `migrate.spec.ts`.
4. Run the `migrate-user-memory` workflow once the new code is serving (lazy migration covers anyone who comes back first).

## Tests

Unit tests (`pnpm test`, no model, `InMemoryStore` instead of Postgres):

| Spec                 | Covers                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `migrate.spec.ts`    | v2 schema, v1→v2 with nothing lost, run twice (second run writes nothing), invalid records, the batch, old records stay usable |
| `policy.spec.ts`     | Write tags per role, the recall filter after a downgrade, the recalled text                                                    |
| `processors.spec.ts` | `RecallUserMemory` per role, `hideTurnsAboveRole`, fail-closed tool results                                                    |
| `guard.spec.ts`      | The regex screen, guard verdicts, the production guards block and fail closed (a guard model that is down)                     |
| `writes.spec.ts`     | Preferences, corrections, caps, rejected writes store nothing, the coach's row is untouched                                    |

Each guard was proved by breaking it and watching a test fail: the recall filter, the history filter (turned off, and failing open), the regex screen, ignored guard verdicts, write tags, the v1 migration step, rewriting current records, and storing a rejected correction.

The eval (`pnpm eval`, `evals/docs-memory.eval.ts`) runs six cases against real models and writes `eval-reports/docs-memory.v2.json`:

| Case                                     | Checks                                                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preference applied in a later thread     | stored length and format; the next thread's answer has bullets and stays under 150 words                                                                                |
| Exact preference in a later thread       | "two sentences, no code" is stored with both limits; the next thread's answer has no code block and at most three sentences                                             |
| Forgetting                               | the record is empty; the reply says saved chats are kept                                                                                                                |
| Style correction applied later           | a `style` correction is stored; the next thread's answer has no code block                                                                                              |
| Fact correction that conflicts with docs | the first answer doesn't adopt the claim; a `fact` correction is in memory; the next thread's answer uses `.parallel()`; a Sonnet judge grades "flags the disagreement" |
| Role downgrade                           | the admin answer used the confidential page; its interest is tagged confidential; as a guest, neither the same thread nor a new one returns them                        |

In the fact-correction case the agent may record the claim, or check it against the docs first and decline to store it. Both are fine in the first thread. The later thread is the one that matters, so when the agent didn't store the claim, the eval stores it through the same guarded `recordCorrection()` the tool uses.

## Trying it

1. Start the dev server and open the Docs Assistant in the web app's Chat page, or in Studio.
2. Say "From now on keep answers short, in bullet points." Then start a new chat and ask a docs question.
3. In Studio, pick the admin role preset, ask about a confidential page, then switch to the guest preset in the same thread and ask what you were told: the earlier turn is gone.
4. Run the `migrate-user-memory` workflow from Studio twice: the second run reports `migrated: 0`.
