import {
  createLibrary,
  createParser,
  defineComponent,
} from '@openuidev/lang-core';
import {
  GENERATIVE_UI_CATALOG,
  GENERATIVE_UI_FENCE,
  GENERATIVE_UI_ROOT,
  GENERATIVE_UI_ROOT_DESCRIPTION,
  type GenerativeUiComponentName,
  MAX_COMPONENTS_PER_BLOCK,
  type ParseBlock,
} from '@repo/contracts/generative-ui';
import { z } from 'zod';

// The OpenUI library built from the catalog in @repo/contracts/generative-ui.
// apps/web builds the same one in src/lib/generative-ui.ts (contracts hold
// schemas only, and the web app may import nothing else from the
// workspace); catalog.spec.ts checks this one matches the catalog.

function catalogComponent<Name extends GenerativeUiComponentName>(name: Name) {
  return defineComponent({
    name,
    props: GENERATIVE_UI_CATALOG[name].props,
    description: GENERATIVE_UI_CATALOG[name].description,
    // The server only needs the prompt and the parser: no renderers.
    component: null,
  });
}

const sourceCards = catalogComponent('SourceCards');
const steps = catalogComponent('Steps');
const comparisonTable = catalogComponent('ComparisonTable');

const answer = defineComponent({
  name: GENERATIVE_UI_ROOT,
  props: z.object({
    children: z
      .array(z.union([sourceCards.ref, steps.ref, comparisonTable.ref]))
      .min(1)
      .max(MAX_COMPONENTS_PER_BLOCK),
  }),
  description: GENERATIVE_UI_ROOT_DESCRIPTION,
  component: null,
});

export const generativeUiLibrary = createLibrary({
  components: [answer, sourceCards, steps, comparisonTable],
  root: GENERATIVE_UI_ROOT,
});

/**
 * The OpenUI Lang reference for the model: syntax rules and the signature
 * of every catalog component, generated from the library.
 */
export function generativeUiLanguagePrompt(): string {
  return generativeUiLibrary.prompt({
    preamble: `Components are written in OpenUI Lang inside a \`\`\`${GENERATIVE_UI_FENCE} fenced block.`,
  });
}

const parser = createParser(
  generativeUiLibrary.toJSONSchema(),
  GENERATIVE_UI_ROOT,
);

/** Parses a block the way the web app does (for the eval and tests). */
export const parseGenerativeUiBlock: ParseBlock = (source) =>
  parser.parse(source);
