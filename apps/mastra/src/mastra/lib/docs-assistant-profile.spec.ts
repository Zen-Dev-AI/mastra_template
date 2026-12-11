import { describe, expect, it } from 'vitest';
import { canListPages, DOCS_MODEL_BY_ROLE } from './docs-assistant-profile';

describe('docs assistant profile', () => {
  it('gives guests the small model and staff the stronger one', () => {
    expect(DOCS_MODEL_BY_ROLE.guest).toBe('anthropic/claude-haiku-5-5');
    expect(DOCS_MODEL_BY_ROLE.employee).toBe('anthropic/claude-sonnet-5-5');
    expect(DOCS_MODEL_BY_ROLE.admin).toBe('anthropic/claude-sonnet-5-5');
  });

  it('only lets staff list the indexed pages', () => {
    expect(canListPages('guest')).toBe(false);
    expect(canListPages('employee')).toBe(true);
    expect(canListPages('admin')).toBe(true);
  });
});
