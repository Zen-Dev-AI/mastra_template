# `generative-ui/`

Lets the docs assistant answer with real components (numbered steps, a comparison table, source cards) instead of only text. The model chooses a component and fills in its data. It never writes HTML.

## Files

| File                     | What it does                                                             |
| ------------------------ | ------------------------------------------------------------------------ |
| `library.ts`             | Builds the OpenUI library from the catalog: the prompt text and a parser |
| `offer-generative-ui.ts` | A processor that tells the model about the components, when allowed      |
| `route.ts`               | `POST /ag-ui/docs-assistant`: runs the agent and streams AG-UI events    |
| `catalog.spec.ts`        | Tests that bad blocks are rejected and shown as text                     |

The catalog itself is in `packages/contracts/src/generative-ui.ts`, because both the server and the web app need it.

## Data flow

```text
                 @repo/contracts/generative-ui  (names, Zod props, descriptions)
                        │                                   │
                 server builds the prompt            browser checks the answer
                        ▼                                   ▲
browser ─ AG-UI ─► route.ts sets ui: "openui"               │
                        ▼                                   │
                 OfferGenerativeUi adds the catalog         │
                        ▼                                   │
                 model writes text + a fenced block ─ SSE ──┘
                                                            ├─ valid   → React component
                                                            └─ invalid → plain text
```

What the model writes looks like this:

````text
To compare them:

```openui-lang
root = Answer([table])
table = ComparisonTable("Agents and workflows", ["Agent", "Workflow"], [...])
```
````

## Key code

### Only offered to clients that can show it

From `offer-generative-ui.ts`:

```ts
if (requestContext?.get(UI_CONTEXT_KEY) !== 'openui') {
  return messages;
}
```

The same agent also answers on the Docs page, which renders Markdown. If it were always offered components, those users would see raw OpenUI code. The route sets the flag, not the browser and not the model.

### Sending only the newest message

From `route.ts`:

```ts
      threadId: input.data.threadId,
      runId: input.data.runId,
      resourceId: props.data.resourceId,
      messages: [last],
```

AG-UI clients send the whole conversation every time. This agent already keeps the thread in memory, so passing all of it on would save every message again on each turn.

### One definition, used three ways

From `library.ts`:

```ts
    props: GENERATIVE_UI_CATALOG[name].props,
    description: GENERATIVE_UI_CATALOG[name].description,
```

One Zod schema produces the signature in the prompt, the server's parser and the browser's check. The prompt can't promise a component the browser doesn't know.

## Not obvious from the code

- **Why not let the model write HTML?** Its output can be steered by a page it read. HTML would turn that into script running in the user's browser. With a fixed catalog, the worst case is a silly table.
- **The browser makes the final decision.** The prompt asks for valid blocks, but the check happens where the block is rendered. Prompts are requests; validation is the rule.
- **One mistake rejects the whole block.** OpenUI's own parser would drop the bad row and show the rest, and a table with a missing row looks complete. Falling back to text is less pretty and more honest.
- **URLs are limited to `http` and `https`.** A `javascript:` link in a source card would run as code when clicked.
- **"Use a component" needs a "when not to".** Most of the instructions say when to stay with plain text. Without them, models put components in every answer.
- **The question beats a saved preference.** "Always answer in two sentences" shouldn't hide a table the user just asked for. An eval covers exactly this case.
- **A half-streamed block isn't an error.** While the answer is arriving, an open block is `pending`. Only when the answer is complete does it count as broken.
- **AG-UI and OpenUI solve different problems.** AG-UI is the transport: which events travel between an agent and a page. OpenUI Lang is the content: how a component is written as text. You could change one and keep the other.
- **There are two libraries, on purpose.** The web app may import only `@repo/contracts`, so it builds its own from the same catalog. `catalog.spec.ts` checks that this one matches the catalog.
- **Errors after the stream has started can't change the status code.** The response is already a 200, so a failure is sent as a `RUN_ERROR` event.

## Try it

On the web app's Generative UI page, ask "Compare agents and workflows side by side", then "What is workflow state for?". The first gives a table and the second plain text.

## Related

- [Generative UI](../../../../../docs/generative-ui.md), including a comparison with A2UI.
