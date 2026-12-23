# `evals/datasets/`

The questions with known answers that the docs assistant is measured against, often called a golden set.

`docs-assistant.golden.v1.json` has 10 questions: 8 the docs answer and 2 they don't. [`golden-dataset.ts`](../golden-dataset.ts) checks the file with Zod when it's loaded.

## Shape

| Field               | Meaning                                                              |
| ------------------- | -------------------------------------------------------------------- |
| `version`           | Goes up when a question changes meaning                              |
| `corpus`            | The pages to ingest before asking                                    |
| `items[].covered`   | Whether those pages contain the answer                               |
| `expectedSourceUrl` | The page the answer must cite. Only on covered items                 |
| `expectedAnswer`    | What a correct answer contains, for the judge. Not a string to match |

## Data flow

```text
this file ──► golden-dataset.ts ──┬─ corpus         → ingest-pages
              (Zod check)         ├─ question       → the agent
                                  └─ covered,
                                     expected...    → the gates and judges
```

The agent never sees the expected answer.

## Key code

From `golden-dataset.ts`:

```ts
      if (item.covered && !dataset.corpus.includes(item.expectedSourceUrl)) {
```

A covered question whose page isn't in the corpus could never pass. This catches the mistake when the file is loaded, before any model is paid for.

## Not obvious from the file

- **Why there are questions with no answer.** `uncovered-helm` and `uncovered-off-topic` check that the assistant admits a gap. One is technical and the other has nothing to do with software.
- **Why versions.** If you edit a question, old and new scores are no longer comparable, even though the reports look the same. Copy the file to `.v2.json`, raise `version` and point the constant at it.
- **Fixing a typo doesn't need a new version.** Changing what counts as correct does.
- **Add the questions that went wrong.** A real question the assistant got wrong is worth more than an invented one, and it stops the same mistake from coming back.
- **The docs are live pages.** The corpus is fetched from the web on each run, so a rewritten page can change a score with no change in this repo.
- **Don't tune against the set until it's perfect.** With 10 questions you can reach full marks by fitting the prompt to those 10. Keep a few new ones aside to check yourself.

## Related

- [`evals/`](../README.md): how the scores are made.
