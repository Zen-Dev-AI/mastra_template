import {
  createLibrary,
  createParser,
  defineComponent,
} from '@openuidev/lang-core';
import {
  type AnswerPart,
  GENERATIVE_UI_CATALOG,
  GENERATIVE_UI_ROOT,
  GENERATIVE_UI_ROOT_DESCRIPTION,
  type GenerativeUiComponentName,
  MAX_COMPONENTS_PER_BLOCK,
  type ParseBlock,
  planAnswer,
} from '@repo/contracts/generative-ui';
import { z } from 'zod';

// The OpenUI parser for the catalog in @repo/contracts/generative-ui. The
// Mastra server builds the same library (apps/mastra generative-ui/
// library.ts) for the model's prompt; contracts hold schemas only, so the
// parser is built here, from the same catalog.

function catalogComponent<Name extends GenerativeUiComponentName>(name: Name) {
  return defineComponent({
    name,
    props: GENERATIVE_UI_CATALOG[name].props,
    description: GENERATIVE_UI_CATALOG[name].description,
    // Rendering is AnswerView's typed switch over validated props, so the
    // library carries no renderers.
    component: null,
  });
}

const sourceCards = catalogComponent('SourceCards');
const steps = catalogComponent('Steps');
const comparisonTable = catalogComponent('ComparisonTable');

const library = createLibrary({
  components: [
    defineComponent({
      name: GENERATIVE_UI_ROOT,
      props: z.object({
        children: z
          .array(z.union([sourceCards.ref, steps.ref, comparisonTable.ref]))
          .min(1)
          .max(MAX_COMPONENTS_PER_BLOCK),
      }),
      description: GENERATIVE_UI_ROOT_DESCRIPTION,
      component: null,
    }),
    sourceCards,
    steps,
    comparisonTable,
  ],
  root: GENERATIVE_UI_ROOT,
});

const parser = createParser(library.toJSONSchema(), GENERATIVE_UI_ROOT);
const parseBlock: ParseBlock = (source) => parser.parse(source);

/** Splits an answer into prose and validated catalog blocks (or text). */
export function planDocsAnswer(
  answer: string,
  complete: boolean,
): AnswerPart[] {
  return planAnswer(answer, parseBlock, complete);
}
