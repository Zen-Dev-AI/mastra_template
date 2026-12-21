import type { ProcessInputArgs } from '@mastra/core/processors';
import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it } from 'vitest';
import { UI_CONTEXT_KEY } from '../lib/access';
import {
  GENERATIVE_UI_INSTRUCTIONS,
  OfferGenerativeUi,
} from './offer-generative-ui';

function run(ui?: string) {
  const requestContext = new RequestContext();
  if (ui) {
    requestContext.set(UI_CONTEXT_KEY, ui);
  }
  return new OfferGenerativeUi().processInput({
    messages: [],
    systemMessages: [{ role: 'system', content: 'existing' }],
    requestContext,
  } as unknown as ProcessInputArgs);
}

describe('OfferGenerativeUi', () => {
  it('adds the catalog to runs from a client that renders it', () => {
    const result = run('openui');
    expect(result).toMatchObject({
      systemMessages: [
        { content: 'existing' },
        { content: expect.stringContaining(GENERATIVE_UI_INSTRUCTIONS) },
      ],
    });
    const added = (result as { systemMessages: { content: string }[] })
      .systemMessages[1]?.content;
    expect(added).toContain('ComparisonTable(');
  });

  it.each([undefined, 'html', 'OPENUI'])(
    'leaves other runs alone (ui=%s)',
    (ui) => {
      expect(run(ui)).toEqual([]);
    },
  );
});
