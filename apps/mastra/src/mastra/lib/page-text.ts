const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity: string) => {
      if (entity.startsWith('#')) {
        const isHex = entity[1]?.toLowerCase() === 'x';
        const code = Number.parseInt(
          entity.slice(isHex ? 2 : 1),
          isHex ? 16 : 10,
        );
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return ENTITIES[entity.toLowerCase()] ?? match;
    },
  );
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export interface PageText {
  title: string | null;
  text: string;
  truncated: boolean;
}

/**
 * Turns an HTML document into plain text for a model to read: drops scripts,
 * styles and markup, decodes common entities, collapses whitespace and caps
 * the length so one huge page can't blow the model's context.
 */
export function extractPageText(html: string, maxChars: number): PageText {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch?.[1]
    ? collapseWhitespace(decodeEntities(titleMatch[1])) || null
    : null;

  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|template|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi,
      ' ',
    )
    .replace(/<[^>]+>/g, ' ');
  const text = collapseWhitespace(decodeEntities(body));

  return text.length > maxChars
    ? { title, text: text.slice(0, maxChars), truncated: true }
    : { title, text, truncated: false };
}
