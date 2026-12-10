import { describe, expect, it } from 'vitest';
import { extractPageText } from './page-text';

describe('extractPageText', () => {
  it('extracts the title and the visible text', () => {
    const html = `<!doctype html><html><head><title> Hello  World </title>
      <style>body { color: red; }</style></head>
      <body><h1>Heading</h1><p>First <b>bold</b> paragraph.</p>
      <script>console.log('hidden');</script></body></html>`;

    expect(extractPageText(html, 1000)).toEqual({
      title: 'Hello World',
      text: 'Heading First bold paragraph.',
      truncated: false,
    });
  });

  it('decodes named and numeric entities', () => {
    const html = '<p>Fish &amp; chips &lt;3 &#39;quoted&#x27; &copy;</p>';

    expect(extractPageText(html, 1000).text).toBe(
      "Fish & chips <3 'quoted' &copy;",
    );
  });

  it('drops comments, noscript and inline svg', () => {
    const html =
      '<!-- note --><noscript>Enable JS</noscript><svg><text>icon</text></svg>Kept';

    expect(extractPageText(html, 1000).text).toBe('Kept');
  });

  it('returns a null title when there is none', () => {
    expect(extractPageText('<p>No title</p>', 1000).title).toBeNull();
    expect(extractPageText('<title>  </title>', 1000).title).toBeNull();
  });

  it('caps the text and reports truncation', () => {
    const result = extractPageText(`<p>${'a'.repeat(50)}</p>`, 10);

    expect(result.text).toBe('a'.repeat(10));
    expect(result.truncated).toBe(true);
  });
});
