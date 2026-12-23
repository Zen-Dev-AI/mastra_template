import type {
  ProcessInputArgs,
  ProcessInputResult,
  Processor,
} from '@mastra/core/processors';
import { GENERATIVE_UI_FENCE } from '@repo/contracts/generative-ui';
import { UI_CONTEXT_KEY } from '../lib/access';
import { generativeUiLanguagePrompt } from './library';

/**
 * When the docs assistant should pick a component, and when it shouldn't.
 * The component signatures and OpenUI Lang syntax follow, generated from the
 * catalog in @repo/contracts/generative-ui (library.ts).
 */
export const GENERATIVE_UI_INSTRUCTIONS = `Generative UI: this reply can show components from a fixed catalog.

Answer in plain text by default. After your text, add one \`\`\`${GENERATIVE_UI_FENCE} block only when the answer has a shape a component shows better than prose:
- Steps: a procedure the user follows in order (set up, configure, migrate, "how do I ..."). The steps go in the block only: the text is one or two sentences on what the procedure achieves, and never lists or walks through the steps.
- ComparisonTable: the user asks to compare two or more options, or for the differences between them. Always add the table when the passages cover the options.
- SourceCards: the user asks which pages or sources cover a topic. The pages are then the answer: show them as cards (even if there is only one), with one sentence of text, instead of a bulleted list of links. For example:
  \`\`\`${GENERATIVE_UI_FENCE}
  root = Answer([pages])
  pages = SourceCards([{title: "<page title>", url: "<a URL search-docs returned>", excerpt: "<what the page covers, in your words>"}])
  \`\`\`

Use plain text with no block for definitions, explanations, short or yes/no answers, and when the docs don't cover the question.

Rules for a block:
- The text around it introduces or sums up the block without repeating what is in it, and still lists the source URLs, as usual.
- A saved preference for short answers or prose applies to the text. It is not a reason to leave out a block the question asks for.
- Everything in a component comes from the passages, like the rest of your answer. SourceCards only use URLs that search-docs returned.
- Use only the components listed below. Never write HTML or Markdown inside a component.`;

/** The system message added to runs that may render components. */
export function generativeUiSystemPrompt(): string {
  return `${GENERATIVE_UI_INSTRUCTIONS}\n\n${generativeUiLanguagePrompt()}`;
}

/**
 * Offers the component catalog to the model, only on requests whose context
 * says the client can render it (the AG-UI route sets `ui: openui`). The chat
 * route renders Markdown, so its runs never see the catalog.
 */
export class OfferGenerativeUi implements Processor<'offer-generative-ui'> {
  readonly id = 'offer-generative-ui';
  readonly name = 'Offer generative UI';

  processInput({
    messages,
    systemMessages,
    requestContext,
  }: ProcessInputArgs): ProcessInputResult {
    if (requestContext?.get(UI_CONTEXT_KEY) !== 'openui') {
      return messages;
    }
    return {
      messages,
      systemMessages: [
        ...systemMessages,
        { role: 'system', content: generativeUiSystemPrompt() },
      ],
    };
  }
}
