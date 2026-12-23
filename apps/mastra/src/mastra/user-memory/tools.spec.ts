import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { expect, it, vi } from 'vitest';
import { memoryWriteGuards } from '../guardrails/docs-assistant-guards';
import { saveUserPreferencesTool } from './tools';

it('runs the write guards in the trace of the tool call', async () => {
  const spies = memoryWriteGuards.map((guard) =>
    vi
      .spyOn(guard, 'processInput')
      .mockImplementation(async ({ messages }) => messages as never),
  );
  const tracingContext = {};
  const result = await saveUserPreferencesTool.execute?.(
    { styleDetail: 'At most two sentences.' },
    {
      mastra: new Mastra({ storage: new InMemoryStore(), logger: false }),
      agent: { resourceId: 'user-1' },
      tracingContext,
    } as never,
  );
  expect(result).toMatchObject({ saved: true });
  expect(spies.length).toBeGreaterThan(0);
  for (const spy of spies) {
    expect(spy.mock.calls[0]?.[0].tracingContext).toBe(tracingContext);
  }
});
