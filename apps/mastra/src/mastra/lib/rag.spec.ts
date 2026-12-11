import { describe, expect, it } from 'vitest';
import { chunkPage, pageFacets } from './rag';

const page = (text: string) => ({
  url: 'https://example.com/docs',
  title: 'Docs',
  text,
  classification: 'internal' as const,
});

describe('chunkPage', () => {
  it('keeps a short page as one chunk with its source in the metadata', async () => {
    const chunks = await chunkPage(page('Mastra agents call tools.'));

    expect(chunks).toEqual([
      {
        text: 'Mastra agents call tools.',
        metadata: {
          text: 'Mastra agents call tools.',
          url: 'https://example.com/docs',
          title: 'Docs',
          chunkIndex: 0,
          // From the URL path (/docs with no topic segment).
          section: 'other',
          topic: 'docs',
          classification: 'internal',
        },
      },
    ]);
  });

  it('splits a long page into numbered chunks under the size cap', async () => {
    const paragraph = 'Workflows chain typed steps together. '.repeat(20);
    const chunks = await chunkPage(page(Array(8).fill(paragraph).join('\n\n')));

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((chunk) => chunk.metadata.chunkIndex)).toEqual(
      chunks.map((_, index) => index),
    );
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(1_000);
      expect(chunk.metadata.text).toBe(chunk.text);
    }
  });

  it('returns no chunks for an empty page', async () => {
    expect(await chunkPage(page('   '))).toEqual([]);
  });
});

describe('pageFacets', () => {
  it('reads section and topic from docs and reference paths', () => {
    expect(pageFacets('https://mastra.ai/docs/workflows/overview')).toEqual({
      section: 'docs',
      topic: 'workflows',
    });
    expect(pageFacets('https://mastra.ai/reference/rag/overview')).toEqual({
      section: 'reference',
      topic: 'rag',
    });
  });

  it('falls back to "other" for other pages', () => {
    expect(pageFacets('https://example.com/Blog/post')).toEqual({
      section: 'other',
      topic: 'blog',
    });
    expect(pageFacets('https://example.com/')).toEqual({
      section: 'other',
      topic: 'general',
    });
    expect(pageFacets('https://mastra.ai/docs')).toEqual({
      section: 'other',
      topic: 'docs',
    });
  });
});
