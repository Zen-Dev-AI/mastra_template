import { describe, expect, it } from 'vitest';
import {
  classificationForWrite,
  recallableMemory,
  renderRecalledMemory,
} from './policy';
import { emptyUserMemory, type UserMemory } from './schema';

const at = '2026-12-01T10:00:00.000Z';

/** One item per classification, as an admin's long history would hold. */
const mixed: UserMemory = {
  ...emptyUserMemory(),
  preferences: { answerLength: 'short', answerFormat: 'bullets' },
  interests: [
    { topic: 'workflows', classification: 'public' },
    { topic: 'billing service', classification: 'internal' },
    { topic: 'acquisition plans', classification: 'confidential' },
  ],
  corrections: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      kind: 'style',
      statement: 'No code samples.',
      classification: 'public',
      recordedAt: at,
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      kind: 'fact',
      statement: 'The launch moved to March.',
      classification: 'confidential',
      recordedAt: at,
    },
  ],
};

describe('classificationForWrite', () => {
  it("tags free text with the highest level the writer's role can read", () => {
    expect(classificationForWrite('guest')).toBe('public');
    expect(classificationForWrite('employee')).toBe('internal');
    expect(classificationForWrite('admin')).toBe('confidential');
  });
});

describe('recallableMemory', () => {
  it('gives an admin everything', () => {
    expect(recallableMemory(mixed, 'admin')).toEqual(mixed);
  });

  it('hides items above the reader role, whoever wrote them', () => {
    const guest = recallableMemory(mixed, 'guest');
    expect(guest.interests.map((t) => t.topic)).toEqual(['workflows']);
    expect(guest.corrections.map((c) => c.statement)).toEqual([
      'No code samples.',
    ]);

    const employee = recallableMemory(mixed, 'employee');
    expect(employee.interests.map((t) => t.topic)).toEqual([
      'workflows',
      'billing service',
    ]);
    expect(employee.corrections).toHaveLength(1);
  });

  it('keeps enum preferences for every role (they carry no document text)', () => {
    const guest = recallableMemory(mixed, 'guest');
    expect(guest.preferences.answerLength).toBe('short');
    expect(guest.preferences.answerFormat).toBe('bullets');
  });

  it('a downgraded user stops seeing what they wrote at their old level', () => {
    // Written as admin, read after a downgrade to guest.
    const rendered = renderRecalledMemory(recallableMemory(mixed, 'guest'));
    expect(rendered).not.toContain('acquisition plans');
    expect(rendered).not.toContain('launch moved');
    expect(rendered).not.toContain('billing service');
  });
});

describe('renderRecalledMemory', () => {
  it('renders nothing for an empty memory', () => {
    expect(renderRecalledMemory(emptyUserMemory())).toBeNull();
  });

  it('frames preferences as defaults the current question can override', () => {
    const defaults = /current question itself asks for something else/;
    const { preferences, corrections } = mixed;
    const only = (memory: Partial<UserMemory>) =>
      renderRecalledMemory({ ...emptyUserMemory(), ...memory });
    const ofKind = (kind: 'style' | 'fact') =>
      corrections.filter((c) => c.kind === kind);

    expect(only({ preferences })).toMatch(defaults);
    expect(only({ corrections: ofKind('style') })).toMatch(defaults);
    // Nothing to override: a fact correction is a claim, not a preference.
    expect(only({ corrections: ofKind('fact') })).not.toMatch(defaults);
  });

  it('frames fact corrections as unverified claims, not sources', () => {
    const rendered = renderRecalledMemory(mixed)!;
    expect(rendered).toContain(
      'Preferences: answer length: short; format: bullets.',
    );
    expect(rendered).toContain('- No code samples.');
    expect(rendered).toMatch(/unverified, NOT sources/);
    expect(rendered).toMatch(/docs disagree/);
  });
});
