import type { LanguageModelV4 } from '@ai-sdk/provider';
import { Agent } from '@mastra/core/agent';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { expect, it, vi } from 'vitest';
import { workspace } from './agent';

/** A model that asks to run one command. */
const commandModel: LanguageModelV4 = {
  specificationVersion: 'v4',
  provider: 'mock',
  modelId: 'mock',
  supportedUrls: {},
  async doGenerate() {
    return {
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-1',
          toolName: WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND,
          input: JSON.stringify({ command: 'echo hello' }),
        },
      ],
      finishReason: { unified: 'tool-calls', raw: 'tool_use' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    };
  },
  async doStream() {
    throw new Error('Not used.');
  },
};

it('waits for approval before running a command', async () => {
  const run = vi
    .spyOn(workspace.sandbox!, 'executeCommand')
    .mockRejectedValue(new Error('The command ran without approval.'));
  const agent = new Agent({
    id: 'test-agent',
    name: 'Test agent',
    instructions: 'Run the command.',
    model: commandModel,
    workspace,
  });

  const result = await agent.generate('Run it', { maxSteps: 1 });

  expect(result.finishReason).toBe('suspended');
  expect(run).not.toHaveBeenCalled();
});
