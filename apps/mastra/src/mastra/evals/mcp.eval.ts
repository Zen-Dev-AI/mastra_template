import { afterAll, describe, expect, it } from 'vitest';
import { mastra } from '../index';
import { MCP_FETCH_MAX_CHARS } from '../mcp/fetch-policy';
import { disconnectFetchServer, fetchWebPageTool } from '../mcp/vetted-fetch';
import { DOCS_ASSISTANT_GOLDEN_V1, loadGoldenDataset } from './golden-dataset';
import { ingestCorpus } from './ingest-corpus';

// Live MCP checks: the vetted fetch against the real reference fetch server
// (needs uvx and network), and the docs MCP server's tool list and search.

describe('vetted MCP fetch', () => {
  afterAll(disconnectFetchServer);

  const fetchPage = (url: string, startIndex?: number) =>
    fetchWebPageTool.execute?.({ url, startIndex }, {});

  it('fetches an allowed page as fenced, capped Markdown', async () => {
    const result = (await fetchPage(
      'https://mastra.ai/docs/agents/overview',
    )) as {
      url: string;
      content: string;
      truncated: boolean;
    };
    expect(result.url).toBe('https://mastra.ai/docs/agents/overview');
    expect(result.content).toMatch(
      /^<untrusted_page url="https:\/\/mastra\.ai\/docs\/agents\/overview">/,
    );
    expect(result.content.toLowerCase()).toContain('agent');
    const body = result.content.replace(
      /^<untrusted_page[^>]*>\n|\n<\/untrusted_page>$/g,
      '',
    );
    expect(body.length).toBeLessThanOrEqual(MCP_FETCH_MAX_CHARS);
  });

  it('refuses a blocked URL before the server sees it', async () => {
    await expect(
      fetchPage('https://169.254.169.254/latest/meta-data'),
    ).rejects.toThrow(/not allowed/);
    await expect(fetchPage('http://mastra.ai/docs')).rejects.toThrow(/https/);
  });
});

describe('docs MCP server', () => {
  it('exposes only the search tool, and it returns public passages', async () => {
    await ingestCorpus(
      mastra,
      loadGoldenDataset(DOCS_ASSISTANT_GOLDEN_V1).corpus,
    );
    const server = mastra.getMCPServerById('docs');
    if (!server) {
      throw new Error('The docs MCP server is not registered.');
    }
    const { tools } = await server.getToolListInfo();
    expect(tools.map((tool) => tool.name)).toEqual(['searchDocs']);

    const result = await server.executeTool('searchDocs', {
      queryText: 'How do I run workflow steps in parallel?',
    });
    const urls =
      JSON.stringify(result).match(/https:\/\/mastra\.ai\/[^"]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    expect(urls[0]).toBe('https://mastra.ai/docs/workflows/control-flow');
  });
});
