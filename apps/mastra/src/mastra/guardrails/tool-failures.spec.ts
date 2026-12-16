import type { ProcessInputStepArgs } from '@mastra/core/processors';
import { describe, expect, it, vi } from 'vitest';
import {
  findRepeatedToolFailure,
  StopRepeatedToolFailure,
} from './tool-failures';

const toolError = (toolName: string, error: unknown) => ({
  type: 'tool-error',
  toolCallId: 'call',
  toolName,
  input: {},
  error,
});
const text = { type: 'text', text: 'Searching again.' };

describe('findRepeatedToolFailure', () => {
  it('finds the same error from the same tool twice', () => {
    const steps = [
      { content: [toolError('search', new Error('index missing'))] },
      { content: [text, toolError('search', 'index missing')] },
    ];
    expect(findRepeatedToolFailure(steps)).toEqual({
      toolName: 'search',
      error: 'index missing',
      count: 2,
    });
  });

  it('ignores different errors and different tools', () => {
    const steps = [
      { content: [toolError('search', 'bad query')] },
      { content: [toolError('search', 'timeout')] },
      { content: [toolError('fetch', 'bad query')] },
    ];
    expect(findRepeatedToolFailure(steps)).toBeNull();
  });

  it('honours a higher limit', () => {
    const steps = [
      { content: [toolError('search', 'x')] },
      { content: [toolError('search', 'x')] },
    ];
    expect(findRepeatedToolFailure(steps, 3)).toBeNull();
  });
});

describe('StopRepeatedToolFailure', () => {
  it('aborts with the tool and error', () => {
    const abort = vi.fn((reason?: string): never => {
      throw new Error(reason);
    });
    const guard = new StopRepeatedToolFailure();
    const steps = [
      { content: [toolError('search', 'x')] },
      { content: [toolError('search', 'x')] },
    ];
    expect(() =>
      guard.processInputStep({
        steps,
        abort,
      } as unknown as ProcessInputStepArgs),
    ).toThrow(/search failed 2 times with the same error \(x\)/);
  });

  it('lets a clean run continue', () => {
    const abort = vi.fn();
    new StopRepeatedToolFailure().processInputStep({
      steps: [{ content: [text] }],
      abort,
    } as unknown as ProcessInputStepArgs);
    expect(abort).not.toHaveBeenCalled();
  });
});
