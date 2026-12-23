import { Agent } from '@mastra/core/agent';
import { RequestContext } from '@mastra/core/request-context';
import { PgVector } from '@mastra/pg';
import { expect, it, vi } from 'vitest';
import { searchDocsTool } from './docs-assistant-agent';

vi.mock('../lib/docs-search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/docs-search')>()),
  embedQuery: async () => [0.1],
}));

it('runs the reranker in the trace of the search', async () => {
  const generate = vi
    .spyOn(Agent.prototype, 'generate')
    .mockResolvedValue({ object: { score: 1 } } as never);
  const vectorStore = Object.create(PgVector.prototype) as PgVector;
  vectorStore.query = async () => [
    { id: '1', score: 0.9, metadata: { text: 'a', url: 'https://a.test' } },
  ];
  const tracingContext = { currentSpan: { id: 'search' } };
  await searchDocsTool.execute?.({ queryText: 'q' }, {
    mastra: { getVector: () => vectorStore },
    requestContext: new RequestContext(),
    tracingContext,
  } as never);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ tracingContext }),
  );
});
