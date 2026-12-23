import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createWorkflow } from '@mastra/core/workflows';
import { PageUrlInputSchema } from '@repo/contracts/mastra';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchPage, pageSchema } from './page-summary-workflow';

// The step every page-reading workflow shares (summaries, docs, triage).
const fetchTestWorkflow = createWorkflow({
  id: 'fetch-test',
  inputSchema: PageUrlInputSchema,
  outputSchema: pageSchema,
})
  .then(fetchPage)
  .commit();

describe('fetch-page', () => {
  let server: Server;
  let requests = 0;

  beforeAll(async () => {
    server = createServer((_request, response) => {
      requests += 1;
      response.setHeader('content-type', 'text/html');
      response.end('<title>Internal</title><p>Internal page.</p>');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
  });
  afterAll(() => {
    server.close();
  });

  it('refuses a page on a private address', async () => {
    const { port } = server.address() as AddressInfo;
    const run = await fetchTestWorkflow.createRun();
    const result = await run.start({
      inputData: { url: `http://127.0.0.1:${port}/` },
    });

    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.error.message).toMatch(/private or local address/);
    expect(requests).toBe(0);
  });
});
