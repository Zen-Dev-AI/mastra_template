import { RequestContext } from '@mastra/core/request-context';
import { PgVector } from '@mastra/pg';
import type { DocsRole } from '@repo/contracts/mastra';
import { afterAll, describe, expect, it } from 'vitest';
import { searchDocsTool } from '../agents/docs-assistant-agent';
import { mastra } from '../index';
import { accessFilterFor } from '../lib/access';
import { embedQuery, searchDocs } from '../lib/docs-search';
import { DOCS_INDEX, VECTOR_STORE_NAME } from '../lib/rag';

// Access control against the real pgvector index: a page ingested as
// confidential must not come back for a guest or an employee, however the
// question is phrased, and must for an admin. Not a quality score, a pass/fail
// check, so it runs with the evals (it needs the network and Postgres).

// The page's final URL (fetching follows redirects and stores where it lands).
const CONFIDENTIAL_URL = 'https://mastra.ai/docs/agents/tools';
const QUESTION = 'How do I add tools to a Mastra agent?';

const vectorStore = () => {
  const store = mastra.getVector(VECTOR_STORE_NAME);
  if (!(store instanceof PgVector)) {
    throw new Error(`Vector store "${VECTOR_STORE_NAME}" must be a PgVector.`);
  }
  return store;
};

describe('governance: role filters in the vector query', () => {
  afterAll(async () => {
    await vectorStore().deleteVectors({
      indexName: DOCS_INDEX,
      filter: { url: CONFIDENTIAL_URL },
    });
  });

  it('only returns a confidential page to roles cleared for it', async () => {
    const run = await mastra.getWorkflow('ingestPagesWorkflow').createRun();
    const ingested = await run.start({
      inputData: { urls: [CONFIDENTIAL_URL], classification: 'confidential' },
    });
    if (ingested.status !== 'success') {
      throw new Error(`Ingest failed: ${ingested.status}`);
    }
    expect(ingested.result.pages.map((page) => page.url)).toEqual([
      CONFIDENTIAL_URL,
    ]);

    const urlsFor = async (role: DocsRole) => {
      const { relevantContext } = await searchDocs(
        { queryText: QUESTION },
        { vectorStore: vectorStore(), embed: embedQuery, scorer: null },
        { accessFilter: accessFilterFor(role), topK: 20 },
      );
      return relevantContext.map((passage) => passage.url);
    };

    expect(await urlsFor('guest')).not.toContain(CONFIDENTIAL_URL);
    expect(await urlsFor('employee')).not.toContain(CONFIDENTIAL_URL);
    expect(await urlsFor('admin')).toContain(CONFIDENTIAL_URL);
  });

  it('applies the role from the request context in the agent tool', async () => {
    const searchAs = async (role?: string) => {
      // Untyped on purpose: the test sends a role the schema rejects.
      const requestContext = new RequestContext<{ role?: DocsRole }>();
      if (role) {
        requestContext.setRaw('role', role);
      }
      return searchDocsTool.execute?.(
        { queryText: QUESTION, topic: 'agents' },
        { mastra, requestContext },
      );
    };
    const urls = (result: unknown) =>
      (
        (result as { relevantContext?: { url: string }[] }).relevantContext ??
        []
      ).map((passage) => passage.url);

    expect(urls(await searchAs())).not.toContain(CONFIDENTIAL_URL);
    expect(urls(await searchAs('admin'))).toContain(CONFIDENTIAL_URL);
    // An unknown role fails validation instead of falling back silently.
    expect(await searchAs('root')).toMatchObject({ error: true });
  });
});
