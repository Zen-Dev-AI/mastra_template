import {
  type AnswerPart,
  fallbackText,
  GENERATIVE_UI_CATALOG,
  GENERATIVE_UI_COMPONENT_NAMES,
  GENERATIVE_UI_ROOT,
  planAnswer as planWith,
  validateGenerativeUiBlock as validateWith,
} from '@repo/contracts/generative-ui';
import { describe, expect, it } from 'vitest';
import {
  generativeUiLanguagePrompt,
  generativeUiLibrary,
  parseGenerativeUiBlock,
} from './library';

// The catalog and its validation live in @repo/contracts/generative-ui; they
// are tested here, with this app's OpenUI parser, because the contracts
// package has no test runner of its own.

const validateGenerativeUiBlock = (source: string) =>
  validateWith(source, parseGenerativeUiBlock);
const planAnswer = (answer: string, complete = true) =>
  planWith(answer, parseGenerativeUiBlock, complete);

const block = (...lines: string[]) =>
  ['```openui-lang', ...lines, '```'].join('\n');

const steps = [
  'root = Answer([s])',
  's = Steps("Run a workflow", [{title: "Create it", detail: "createWorkflow()"}, {title: "Start a run"}])',
];
const table = [
  'root = Answer([t])',
  't = ComparisonTable("Agent or workflow", ["Agent", "Workflow"], [{label: "Who picks the steps", cells: ["The model", "You"]}])',
];
const sources = [
  'root = Answer([c])',
  'c = SourceCards([{title: "Workflows overview", url: "https://mastra.ai/docs/workflows/overview", excerpt: "How workflows run"}])',
];

function only(parts: AnswerPart[], kind: AnswerPart['kind']) {
  return parts.filter((part) => part.kind === kind);
}

describe('generative UI catalog', () => {
  it('builds the OpenUI library from exactly the catalog, plus the root', () => {
    expect(Object.keys(generativeUiLibrary.components).sort()).toEqual(
      [GENERATIVE_UI_ROOT, ...GENERATIVE_UI_COMPONENT_NAMES].sort(),
    );
    expect(generativeUiLibrary.root).toBe(GENERATIVE_UI_ROOT);
  });

  it('rejects whatever the parser reports as an error', () => {
    const failing = () => ({
      root: null,
      meta: {
        incomplete: false,
        unresolved: [],
        errors: [{ code: 'parse-failed', component: '', path: '' }],
      },
    });
    expect(validateWith('anything', failing)).toMatchObject({ ok: false });
    expect(
      validateWith('anything', () => {
        throw new Error('parser crashed');
      }),
    ).toEqual({ ok: false, reason: 'parse-failed' });
  });

  it('describes every component to the model', () => {
    const prompt = generativeUiLanguagePrompt();
    for (const name of GENERATIVE_UI_COMPONENT_NAMES) {
      expect(prompt).toContain(`${name}(`);
      expect(prompt).toContain(GENERATIVE_UI_CATALOG[name].description);
    }
    expect(prompt).toContain('```openui-lang');
  });
});

describe('validateGenerativeUiBlock: valid blocks render', () => {
  it.each([
    ['Steps', steps],
    ['ComparisonTable', table],
    ['SourceCards', sources],
  ])('%s', (name, lines) => {
    const result = validateGenerativeUiBlock(lines.join('\n'));
    expect(result).toMatchObject({ ok: true, elements: [{ name }] });
  });

  it('keeps several components in order', () => {
    const result = validateGenerativeUiBlock(
      ['root = Answer([s, t])', steps[1], table[1]].join('\n'),
    );
    expect(result.ok && result.elements.map((e) => e.name)).toEqual([
      'Steps',
      'ComparisonTable',
    ]);
  });

  it('returns the props the schema parsed (trimmed)', () => {
    const result = validateGenerativeUiBlock(
      'root = Answer([s])\ns = Steps("  Padded  ", [{title: "a"}, {title: "b"}])',
    );
    expect(result.ok && result.elements[0]?.props).toMatchObject({
      title: 'Padded',
    });
  });
});

describe('validateGenerativeUiBlock: everything else is rejected', () => {
  it.each([
    ['an unknown component', 'root = Answer([x])\nx = Html("<b>hi</b>")'],
    [
      'a valid component next to an unknown one',
      `root = Answer([s, x])\n${steps[1]}\nx = Html("<b>hi</b>")`,
    ],
    [
      'a wrong prop type',
      'root = Answer([s])\ns = Steps(42, [{title: "a"}, {title: "b"}])',
    ],
    [
      'a missing required prop',
      'root = Answer([s])\ns = Steps("Only a title")',
    ],
    [
      'a javascript: URL',
      'root = Answer([c])\nc = SourceCards([{title: "x", url: "javascript:alert(1)"}])',
    ],
    [
      'a data: URL',
      'root = Answer([c])\nc = SourceCards([{title: "x", url: "data:text/html,<script>1</script>"}])',
    ],
    [
      'a row with the wrong number of cells',
      'root = Answer([t])\nt = ComparisonTable("T", ["A", "B"], [{label: "L", cells: ["only one"]}])',
    ],
    ['too few steps', 'root = Answer([s])\ns = Steps("T", [{title: "one"}])'],
    [
      'an empty string',
      'root = Answer([s])\ns = Steps("   ", [{title: "a"}, {title: "b"}])',
    ],
    [
      'too many components',
      `root = Answer([a, b, c, d])\n${['a', 'b', 'c', 'd'].map((id) => `${id} = Steps("T", [{title: "x"}, {title: "y"}])`).join('\n')}`,
    ],
    ['an empty root', 'root = Answer([])'],
    ['no root', 's = Steps("T", [{title: "x"}, {title: "y"}])'],
    [
      'a catalog component as the root',
      'root = Steps("T", [{title: "x"}, {title: "y"}])',
    ],
    ['an undefined reference', 'root = Answer([missing])'],
    [
      'extra arguments',
      'root = Answer([s])\ns = Steps("T", [{title: "x"}, {title: "y"}], "extra")',
    ],
    ['not OpenUI Lang at all', '<div onclick="alert(1)">hi</div>'],
  ])('%s', (_label, source) => {
    expect(validateGenerativeUiBlock(source).ok).toBe(false);
  });
});

describe('planAnswer', () => {
  it('leaves an answer with no block as text', () => {
    expect(planAnswer('Workflow state holds values across steps.')).toEqual([
      { kind: 'text', text: 'Workflow state holds values across steps.' },
    ]);
  });

  it('splits prose and a valid block, in order', () => {
    const parts = planAnswer(
      `Here is how.\n\n${block(...steps)}\n\nSources: https://mastra.ai/docs/workflows/overview`,
    );
    expect(parts.map((part) => part.kind)).toEqual([
      'text',
      'components',
      'text',
    ]);
  });

  it('shows an invalid block as plain text, never as markup', () => {
    const parts = planAnswer(
      `Intro.\n${block('root = Answer([x])', 'x = Html("<img src=x onerror=alert(1)>")')}`,
    );
    expect(only(parts, 'components')).toHaveLength(0);
    const [fallback] = only(parts, 'fallback');
    expect(fallback).toMatchObject({
      kind: 'fallback',
      reason: expect.stringContaining('unknown-component'),
    });
    // The fallback is text the web app renders as a text node.
    expect(fallback && 'text' in fallback && fallback.text).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('rejects a block whose props fail the schema', () => {
    const [fallback] = only(
      planAnswer(
        block(
          'root = Answer([c])',
          'c = SourceCards([{title: "Bad", url: "javascript:alert(1)"}])',
        ),
      ),
      'fallback',
    );
    expect(fallback).toMatchObject({
      reason: expect.stringContaining('invalid-props in SourceCards'),
    });
  });

  it('marks a block that is still streaming as pending', () => {
    const partial = `Intro.\n\`\`\`openui-lang\n${steps[0]}\ns = Steps("Run`;
    expect(planAnswer(partial, false).at(-1)).toEqual({ kind: 'pending' });
  });

  it('falls back on a block left unclosed when the answer is complete', () => {
    const partial = `Intro.\n\`\`\`openui-lang\n${steps.join('\n')}`;
    expect(planAnswer(partial, true).at(-1)).toMatchObject({
      kind: 'fallback',
      reason: 'unclosed block',
    });
  });

  it('leaves other fenced code alone', () => {
    const answer = 'Use:\n```ts\nconst a = 1;\n```';
    expect(planAnswer(answer)).toEqual([{ kind: 'text', text: answer }]);
  });

  it('judges each block on its own', () => {
    const parts = planAnswer(
      `${block(...steps)}\n${block('root = Answer([x])', 'x = Nope("a")')}`,
    );
    expect(parts.map((part) => part.kind)).toEqual(['components', 'fallback']);
  });
});

describe('fallbackText', () => {
  it('keeps the strings of the block, one per line, without syntax', () => {
    expect(fallbackText(steps.join('\n'))).toBe(
      'Run a workflow\nCreate it\ncreateWorkflow()\nStart a run',
    );
  });

  it('unescapes string literals', () => {
    expect(fallbackText('x = Steps("say \\"hi\\"")')).toBe('say "hi"');
  });

  it('shows a block with no strings as written', () => {
    expect(fallbackText('root = Answer([])')).toBe('root = Answer([])');
  });
});
