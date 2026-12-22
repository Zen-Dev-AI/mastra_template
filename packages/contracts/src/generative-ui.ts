import { z } from 'zod';

/**
 * The generative UI catalog of the docs assistant (docs/generative-ui.md).
 *
 * The agent may answer with plain text, or add a block of OpenUI Lang that
 * picks components from this catalog. This file is the one place the catalog
 * is defined (components, props, descriptions) and judged: the server builds
 * the model's prompt from it, and the web app validates the model's blocks
 * with it before rendering anything. A block that names an unknown
 * component, or whose props fail these Zod schemas, is shown as plain text
 * instead. Nothing the model writes is ever rendered as HTML.
 *
 * Contracts hold schemas only, so the OpenUI parser itself is passed in
 * (`ParseBlock`): each app builds it from this catalog with
 * `@openuidev/lang-core` (apps/mastra generative-ui/library.ts,
 * apps/web lib/generative-ui.ts).
 */

/** The fence tag the model wraps OpenUI Lang in. */
export const GENERATIVE_UI_FENCE = 'openui-lang';

/** Name of the root component every block must start with. */
export const GENERATIVE_UI_ROOT = 'Answer';

const text = (max: number) => z.string().trim().min(1).max(max);

// Only web links: a javascript: or data: URL in a card would be a script
// injection, so it fails validation and the block falls back to text.
const WebUrlSchema = z.url({ protocol: /^https?$/ });

export const SourceCardsPropsSchema = z.object({
  sources: z
    .array(
      z.object({
        title: text(120),
        url: WebUrlSchema,
        excerpt: text(300).optional(),
      }),
    )
    .min(1)
    .max(6),
});
export type SourceCardsProps = z.infer<typeof SourceCardsPropsSchema>;

export const StepsPropsSchema = z.object({
  title: text(120),
  steps: z
    .array(z.object({ title: text(120), detail: text(400).optional() }))
    .min(2)
    .max(10),
});
export type StepsProps = z.infer<typeof StepsPropsSchema>;

export const ComparisonTablePropsSchema = z
  .object({
    title: text(120),
    // Headers of the value columns. Each row has a label, then one cell per
    // column.
    columns: z.array(text(60)).min(2).max(5),
    rows: z
      .array(z.object({ label: text(80), cells: z.array(text(200)) }))
      .min(1)
      .max(12),
  })
  .refine(
    (table) =>
      table.rows.every((row) => row.cells.length === table.columns.length),
    { message: 'every row needs one cell per column', path: ['rows'] },
  );
export type ComparisonTableProps = z.infer<typeof ComparisonTablePropsSchema>;

/** Every catalog component: its props schema and what the model is told. */
export const GENERATIVE_UI_CATALOG = {
  SourceCards: {
    props: SourceCardsPropsSchema,
    description:
      'Cards for the documentation pages an answer is based on: title, URL and an optional one-line excerpt in your own words.',
  },
  Steps: {
    props: StepsPropsSchema,
    description:
      'A numbered procedure: a title, then 2 to 10 steps, each with a short title and optional detail.',
  },
  ComparisonTable: {
    props: ComparisonTablePropsSchema,
    description:
      'A table comparing 2 to 5 options: a title, the option names as columns, and rows of a label plus one cell per column.',
  },
} as const;

export type GenerativeUiComponentName = keyof typeof GENERATIVE_UI_CATALOG;
export const GENERATIVE_UI_COMPONENT_NAMES = Object.keys(
  GENERATIVE_UI_CATALOG,
) as GenerativeUiComponentName[];

/** A catalog component with props that passed its schema. */
export type GenerativeUiElement =
  | { name: 'SourceCards'; props: SourceCardsProps }
  | { name: 'Steps'; props: StepsProps }
  | { name: 'ComparisonTable'; props: ComparisonTableProps };

/** Most components one block may hold. */
export const MAX_COMPONENTS_PER_BLOCK = 3;

/** What the model is told about the root component. */
export const GENERATIVE_UI_ROOT_DESCRIPTION = `The root: 1 to ${MAX_COMPONENTS_PER_BLOCK} components, shown in order.`;

/**
 * The part of an OpenUI `ParseResult` this module reads, typed structurally
 * so contracts don't depend on the parser.
 */
export interface ParsedBlock {
  root: { typeName: string; props: Record<string, unknown> } | null;
  meta: {
    incomplete: boolean;
    unresolved: string[];
    errors: {
      code: string;
      component: string;
      path: string;
      severity?: 'warning';
    }[];
  };
}

/** Parses one block of OpenUI Lang (an app's lang-core parser). */
export type ParseBlock = (source: string) => ParsedBlock;

/** One piece of an answer, in order. */
export type AnswerPart =
  /** Prose outside any OpenUI block, shown as text. */
  | { kind: 'text'; text: string }
  /** A valid OpenUI block: catalog components with validated props. */
  | { kind: 'components'; elements: GenerativeUiElement[] }
  /** An invalid OpenUI block, shown as plain text instead. */
  | { kind: 'fallback'; text: string; reason: string }
  /** An OpenUI block that is still streaming in. */
  | { kind: 'pending' };

type BlockResult =
  | { ok: true; elements: GenerativeUiElement[] }
  | { ok: false; reason: string };

function describe(error: ParsedBlock['meta']['errors'][number]): string {
  return `${error.code} in ${error.component}${error.path}`;
}

function validateElement(
  node: unknown,
): { ok: true; element: GenerativeUiElement } | { ok: false; reason: string } {
  const element = node as { typeName?: unknown; props?: unknown } | null;
  if (
    typeof element !== 'object' ||
    element === null ||
    typeof element.typeName !== 'string'
  ) {
    return { ok: false, reason: 'not a component' };
  }
  if (!Object.hasOwn(GENERATIVE_UI_CATALOG, element.typeName)) {
    return { ok: false, reason: `unknown-component ${element.typeName}` };
  }
  const name = element.typeName as GenerativeUiComponentName;
  const parsed = GENERATIVE_UI_CATALOG[name].props.safeParse(element.props);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      reason: `invalid-props in ${name}/${issue?.path.join('/') ?? ''}: ${issue?.message ?? 'invalid'}`,
    };
  }
  return {
    ok: true,
    element: { name, props: parsed.data } as GenerativeUiElement,
  };
}

/**
 * Parses one OpenUI Lang block and validates it against the catalog. The
 * whole block is rejected on any error: OpenUI's parser drops a component it
 * can't validate and renders the rest, which could show a table with rows
 * missing as if it were complete.
 */
export function validateGenerativeUiBlock(
  source: string,
  parse: ParseBlock,
): BlockResult {
  let result: ParsedBlock;
  try {
    result = parse(source);
  } catch {
    return { ok: false, reason: 'parse-failed' };
  }
  const errors = result.meta.errors.filter(
    (error) => error.severity !== 'warning',
  );
  if (errors.length > 0) {
    return { ok: false, reason: errors.map(describe).join('; ') };
  }
  if (result.meta.incomplete || result.meta.unresolved.length > 0) {
    return { ok: false, reason: 'incomplete block' };
  }
  const root = result.root;
  if (!root || root.typeName !== GENERATIVE_UI_ROOT) {
    return { ok: false, reason: `no ${GENERATIVE_UI_ROOT} root` };
  }
  const children: unknown = root.props.children;
  if (
    !Array.isArray(children) ||
    children.length === 0 ||
    children.length > MAX_COMPONENTS_PER_BLOCK
  ) {
    return {
      ok: false,
      reason: `${GENERATIVE_UI_ROOT} needs 1 to ${MAX_COMPONENTS_PER_BLOCK} components`,
    };
  }
  const elements: GenerativeUiElement[] = [];
  for (const child of children) {
    const checked = validateElement(child);
    if (!checked.ok) {
      return checked;
    }
    elements.push(checked.element);
  }
  return { ok: true, elements };
}

const STRING_LITERAL = /"((?:\\.|[^"\\])*)"/g;

/**
 * The readable text of a rejected block: its string literals, one per line,
 * so the user still gets the content without OpenUI Lang syntax. A block
 * with no strings is shown as it was written.
 */
export function fallbackText(source: string): string {
  const strings: string[] = [];
  for (const match of source.matchAll(STRING_LITERAL)) {
    try {
      strings.push(JSON.parse(`"${match[1]}"`) as string);
    } catch {
      strings.push(match[1] ?? '');
    }
  }
  const lines = strings.map((value) => value.trim()).filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : source.trim();
}

const FENCE_OPEN = new RegExp(
  String.raw`^[ \t]*\`\`\`${GENERATIVE_UI_FENCE}[ \t]*$`,
  'm',
);
const FENCE_CLOSE = /^[ \t]*```[ \t]*$/m;

function pushText(parts: AnswerPart[], value: string) {
  const trimmed = value.trim();
  if (trimmed) {
    parts.push({ kind: 'text', text: trimmed });
  }
}

/**
 * Splits an answer into prose and OpenUI blocks, validating each block.
 * Call it again on every streamed update: a block whose closing fence hasn't
 * arrived yet is `pending` until `complete` is true, then it is judged like
 * any other (an unclosed block at the end falls back to text).
 */
export function planAnswer(
  answer: string,
  parse: ParseBlock,
  complete = true,
): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let rest = answer;
  for (;;) {
    const open = FENCE_OPEN.exec(rest);
    if (!open) {
      pushText(parts, rest);
      return parts;
    }
    pushText(parts, rest.slice(0, open.index));
    const body = rest.slice(open.index + open[0].length);
    const close = FENCE_CLOSE.exec(body);
    if (!close) {
      if (!complete) {
        parts.push({ kind: 'pending' });
      } else {
        parts.push({
          kind: 'fallback',
          text: fallbackText(body),
          reason: 'unclosed block',
        });
      }
      return parts;
    }
    const source = body.slice(0, close.index);
    const checked = validateGenerativeUiBlock(source, parse);
    parts.push(
      checked.ok
        ? { kind: 'components', elements: checked.elements }
        : {
            kind: 'fallback',
            text: fallbackText(source),
            reason: checked.reason,
          },
    );
    rest = body.slice(close.index + close[0].length);
  }
}
