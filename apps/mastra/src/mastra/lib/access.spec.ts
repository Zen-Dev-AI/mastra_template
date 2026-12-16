import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it } from 'vitest';
import {
  accessFilterFor,
  DocsRequestContextSchema,
  ROLE_CLEARANCE,
  roleFrom,
} from './access';

describe('ROLE_CLEARANCE', () => {
  it('widens with each role and only guests are limited to public', () => {
    expect(ROLE_CLEARANCE.guest).toEqual(['public']);
    expect(ROLE_CLEARANCE.employee).toEqual(['public', 'internal']);
    expect(ROLE_CLEARANCE.admin).toContain('confidential');
  });
});

describe('roleFrom', () => {
  it('reads the role from the request context', () => {
    const context = new RequestContext();
    context.set('role', 'employee');
    expect(roleFrom(context)).toBe('employee');
  });

  it('falls back to guest when the role is missing or unknown', () => {
    expect(roleFrom(undefined)).toBe('guest');
    expect(roleFrom(new RequestContext())).toBe('guest');
    const context = new RequestContext();
    context.set('role', 'root');
    expect(roleFrom(context)).toBe('guest');
  });
});

describe('DocsRequestContextSchema', () => {
  it('rejects an unknown role and accepts none', () => {
    expect(DocsRequestContextSchema.safeParse({ role: 'root' }).success).toBe(
      false,
    );
    expect(DocsRequestContextSchema.safeParse({}).success).toBe(true);
  });
});

describe('accessFilterFor', () => {
  it('limits the search to the classifications the role is cleared for', () => {
    expect(accessFilterFor('guest')).toEqual({
      classification: { $in: ['public'] },
    });
    expect(accessFilterFor('employee')).toEqual({
      classification: { $in: ['public', 'internal'] },
    });
  });
});
