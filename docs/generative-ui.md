# Generative UI

The docs assistant can answer with components from a trusted catalog, not only text: steps for a procedure, a table for a comparison, cards for sources. It uses [OpenUI](https://openui.com), which Mastra integrates over the [AG-UI](https://docs.ag-ui.com) protocol. The model never writes markup. It writes a short OpenUI Lang program that names catalog components and their props. The web app validates that program against the catalog's Zod schemas, and anything that fails is shown as plain text.

````
web /generative-ui ──AG-UI (SSE)──▶ POST /ag-ui/docs-assistant ──@ag-ui/mastra──▶ docs assistant
   │                                    sets requestContext.ui = 'openui'          + OfferGenerativeUi
   │                                                                                 (catalog prompt)
   ▼
planAnswer(text): prose │ ```openui-lang block → parse → Zod per component → components | text fallback
````

## The catalog: one place

[`packages/contracts/src/generative-ui.ts`](../packages/contracts/src/generative-ui.ts) (`@repo/contracts/generative-ui`) defines the catalog and how it is judged:

- **Components and props.** `SourceCards`, `Steps` and `ComparisonTable`, each a Zod object with limits (lengths, counts, http(s) URLs only, one cell per column), plus the description the model gets.
- **The validator.** `planAnswer(text, parse, complete)` splits an answer into prose and `openui-lang` blocks and judges each block.

Contracts hold Zod schemas only (`AGENTS.md`), so the OpenUI parser is passed in, typed structurally (`ParseBlock`). Each app builds the OpenUI library from the catalog with `@openuidev/lang-core` (`defineComponent`, `createLibrary`), under a root `Answer` that holds one to three components, with no renderers:

- [`apps/mastra/.../generative-ui/library.ts`](../apps/mastra/src/mastra/generative-ui/library.ts): `generativeUiLanguagePrompt()` is `library.prompt()`, the OpenUI Lang syntax rules and each component's signature, generated from the schemas so the prompt can't drift from validation. Its parser is for the eval and the tests.
- [`apps/web/src/lib/generative-ui.ts`](../apps/web/src/lib/generative-ui.ts): the same library, for the parser (`planDocsAnswer()`). The web app may import only `@repo/contracts` from the workspace, so the twenty lines that build the library appear twice. The catalog they read is defined once.

The web renderers are typed by the catalog's names (`RENDERERS` in [catalog-components.tsx](../apps/web/src/pages/generative-ui/components/catalog-components.tsx)), so a component added to the catalog without a renderer fails the typecheck.

| Component         | Props (positional, in this order)                               | For                                   |
| ----------------- | --------------------------------------------------------------- | ------------------------------------- |
| `Steps`           | `title`, `steps: {title, detail?}[]` (2 to 10)                  | A procedure the user follows in order |
| `ComparisonTable` | `title`, `columns: string[]` (2 to 5), `rows: {label, cells}[]` | Comparing options side by side        |
| `SourceCards`     | `sources: {title, url, excerpt?}[]` (1 to 6)                    | Which pages cover a topic             |

A valid block looks like this:

````
```openui-lang
root = Answer([s])
s = Steps("Run a workflow", [{title: "Create it", detail: "createWorkflow()"}, {title: "Start a run"}])
```
````

## Validation: text, never HTML

`validateGenerativeUiBlock()` accepts a block only when all of these hold:

1. OpenUI's parser reports no errors. Its codes include `unknown-component`, `type-mismatch`, `missing-required`, `excess-args` and `no-root`.
2. Nothing is unresolved or cut off.
3. The root is `Answer` with one to three children.
4. Every child is a catalog component whose props pass its Zod schema.

Step 4 is there because OpenUI's type check comes from the JSON Schema and skips refinements and formats: it doesn't check a URL's scheme, string lengths, or a table's cell count.

**The whole block is rejected on any error.** OpenUI's own renderer drops a component it can't validate and renders the rest, so a table with a bad row could look complete. Here a rejected block becomes a `fallback` part:

- Its text is the block's string literals, one per line (`fallbackText()`), so the user still gets the content without the syntax.
- It carries a short reason ("Shown as text: … unknown-component in Html"), and the web app renders it as a React text node.

The rest of the answer renders as follows:

- **Prose** outside a block is Markdown, rendered by Streamdown as in the chat. Streamdown sanitizes raw HTML.
- **Components** are React components that receive validated props. Links are only http(s), with `rel="noopener noreferrer"`.
- **No model output** reaches `dangerouslySetInnerHTML`.

While an answer streams, a block whose closing fence hasn't arrived yet is `pending` ("Building a component…"). Once the answer is complete, a block left unclosed falls back to text.

## When the agent uses a component

[`offer-generative-ui.ts`](../apps/mastra/src/mastra/generative-ui/offer-generative-ui.ts) holds the guidance, added as a system message by the `OfferGenerativeUi` input processor:

- **The default is plain text.** A block comes after the text, and only when the answer has a component's shape: a procedure, a side-by-side comparison, or a list of sources. The text introduces the block without repeating it, so steps aren't shown twice.
- **The question beats saved preferences.** A user who saved "two sentences, no code" still gets a table when they ask for a side-by-side comparison. The preference applies to the text around it ([memory](./memory-across-runs.md)).
- **No block** for definitions, explanations, short answers, or questions the docs don't cover.
- **Components follow the answer's rules.** Their content comes from the passages, the text still lists the sources, and `SourceCards` only use URLs that search-docs returned.

The processor adds this only when the request context has `ui: 'openui'`. The AG-UI route sets that flag. The chat route doesn't, so chat answers are unchanged. `DocsRequestContextSchema` accepts only `'openui'` for `ui`.

## Transport: AG-UI

[`generative-ui/route.ts`](../apps/mastra/src/mastra/generative-ui/route.ts) serves `POST /ag-ui/docs-assistant`. It wraps the registered docs assistant in `@ag-ui/mastra`'s `MastraAgent` for each request, and streams its AG-UI events as Server-Sent Events. This follows [Mastra's OpenUI guide](https://mastra.ai/docs), with two differences:

- **Only the newest user message is sent to the agent.** AG-UI clients send the whole conversation, but the docs assistant keeps the thread in memory, so replaying it would store every message twice. `toDocsAssistantRun()` validates the body with AG-UI's `RunAgentInputSchema`. It requires `forwardedProps.resourceId` (the browser user id, trusted the same way as the chat route's `memory.resource`) and caps the question at 4,000 characters.
- **Nothing else from the client reaches the agent.** The client's `tools`, `context` and other `forwardedProps` are dropped. Client tools would be offered to the model, and `@ag-ui/mastra` switches on its A2UI tool injection when `forwardedProps.injectA2UITool` is set. `runGuidance` is off, so the agent's own processors (guards, memory, catalog) are the only ones in the run.

The role stays the default, `guest`, as it does in the chat route: the template has no sign-in.

The web page ([`pages/generative-ui`](../apps/web/src/pages/generative-ui/index.tsx)) uses `@ag-ui/client`'s `HttpAgent`. It re-plans the assistant message on every `onMessagesChanged` update.

**Why not OpenUI's React `Renderer` and `AgentInterface`?** They render whatever the parser keeps and drop the rest, and their styling would sit beside the app's shadcn components. The parts that matter, the OpenUI Lang prompt and parser, are OpenUI's own (`@openuidev/lang-core`). The rendering is a small typed switch over validated props.

`@openuidev/lang-core` has a `postinstall` script that reports the install. pnpm doesn't run it, because it isn't in `onlyBuiltDependencies`. Its runtime telemetry is opt-in and isn't turned on here.

## A2UI, compared

[A2UI](https://a2ui.org) is Google's declarative UI protocol. An agent sends JSON messages that describe a surface: components from a catalog, a data model, then a signal to render. A client renderer draws them. `@ag-ui/mastra` supports it as well: `getA2UITools()` adds a `generate_a2ui` tool that hands surface generation to a subagent model, with a validate-and-retry loop against a catalog.

|                       | OpenUI (built here)                                    | A2UI                                                                                       |
| --------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| What the model writes | A compact OpenUI Lang program in the answer text       | JSON surface messages, usually from a separate render subagent                             |
| Catalog               | Zod schemas, used for both the prompt and validation   | A component catalog with an id; validation is structural unless an inline catalog is given |
| Extra model calls     | None: the docs assistant writes the block itself       | One or more subagent calls per surface (the retries)                                       |
| Streaming             | Re-parsed as text arrives                              | Incremental surface and data-model updates                                                 |
| Interactivity         | Read-only here; OpenUI has actions and state, not used | Built for interactive surfaces (forms, data binding, user actions)                         |
| Client                | Any; here a typed React switch                         | An A2UI renderer (Lit, Angular, Flutter, or React via CopilotKit)                          |

**Why A2UI wasn't built.** It isn't a small step from here, for three reasons:

- It needs an A2UI renderer in the web app, plus a catalog in A2UI's format next to the Zod one.
- It needs a second model to generate the surfaces.
- The docs assistant's components are read-only displays of an answer, which OpenUI covers with no extra model calls.

A2UI is the better fit once a surface has to be interactive (a form that edits memory preferences, say) or shared with clients that already speak it.

## Tests and eval

**Unit tests** (no model):

- [catalog.spec.ts](../apps/mastra/src/mastra/generative-ui/catalog.spec.ts): the library matches the catalog, the prompt lists every component, and a parser error or crash rejects the block. Each component renders when valid. Fifteen kinds of invalid block are rejected (unknown component, a valid component next to an unknown one, wrong types, missing props, `javascript:` and `data:` URLs, a wrong cell count, limits, no root, a component as the root, an unresolved reference, extra arguments, HTML). It also covers fallback text, streaming (`pending`, then unclosed), other code fences left alone, and each block judged on its own.
- [offer-generative-ui.spec.ts](../apps/mastra/src/mastra/generative-ui/offer-generative-ui.spec.ts): the catalog is offered only when `ui` is `openui`.
- [route.spec.ts](../apps/mastra/src/mastra/generative-ui/route.spec.ts): only the newest user message is kept, and malformed bodies, missing ids and oversized questions are rejected.

The contracts package has no test runner, so the catalog is tested from `apps/mastra`, with that app's parser. Each guard was proven by breaking it and watching the tests fail. The seven guards were: Zod re-validation, parser errors, the URL scheme, the cell count, the fallback using raw source, the catalog offered to every run, and the route replaying history.

**E2E:** [generative-ui.spec.ts](../apps/e2e/tests/generative-ui.spec.ts) runs against a mocked AG-UI stream. It checks that components render next to text and that source cards are links. It also checks that an unknown component injecting `<b id="injected">` shows as text and adds no element, that a `javascript:` card falls back with no link, that a plain answer stays plain, and that a server error shows an alert.

**Eval:** [docs-generative-ui.eval.ts](../apps/mastra/src/mastra/evals/docs-generative-ui.eval.ts) (`pnpm eval`, real model) asks seven questions, at the same time, with `ui: 'openui'` and plans each answer with the same `planAnswer()`:

- A procedure should pick `Steps`, a comparison `ComparisonTable`, and a which-pages question `SourceCards` (citing only ingested pages). Each needs a valid block with text alongside.
- A procedure's text must not repeat the steps as a numbered list.
- A comparison from a user who saved "two sentences, no code" should still pick `ComparisonTable`.
- A definition and an off-topic question should stay plain text.

The report is `eval-reports/docs-generative-ui.v2.json`.

The agent's choice varies between runs, so read one run as a sample. The first two runs scored 10/12: the which-pages question got a bulleted list of links instead of `SourceCards`. The guidance then gained "show them as cards … instead of a bulleted list" and a placeholder example. The example has no real URL, so copying it can't pass the ingested-pages check. A run after that missed `Steps` once (11/12), and the guidance gained the same "instead of a numbered list" wording. The last two runs scored 12/12.

Version 2 added the repeated-steps check and the saved-preference case. On the old wording it scored 18/20 and 17/20: the saved preference removed the table both times, a plain comparison got no table once, and the steps were repeated in one run. One rule asked for the steps in the block only while another said the text "still answers the question", so the second now says the text doesn't repeat the block. The next three runs scored 20/20.
