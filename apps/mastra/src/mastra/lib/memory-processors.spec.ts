import { Agent } from '@mastra/core/agent';
import { TokenLimiterProcessor, ToolCallFilter } from '@mastra/core/processors';
import { createMockModel } from '@mastra/core/test-utils/llm-mock';
import { describe, expect, it } from 'vitest';
import {
  BULKY_HISTORY_TOOLS,
  CHAT_PROMPT_TOKEN_LIMIT,
  memoryPromptProcessors,
} from './memory-processors';

/** An agent on a mock model that records the prompt it is sent. */
function promptCapturingAgent(
  inputProcessors: ReturnType<typeof memoryPromptProcessors>,
) {
  const prompts: unknown[] = [];
  const spy = (props: { prompt?: unknown }) => prompts.push(props.prompt);
  const agent = new Agent({
    id: 'test-agent',
    name: 'Test agent',
    instructions: 'Answer briefly.',
    model: createMockModel({
      mockText: 'ok',
      version: 'v2',
      spyGenerate: spy,
      spyStream: spy,
    }) as never,
    inputProcessors,
  });
  return { agent, prompts };
}

const toolTurn = (id: string, toolName: string, result: string) => [
  {
    role: 'assistant' as const,
    content: [
      {
        type: 'tool-call' as const,
        toolCallId: id,
        toolName,
        input: { q: id },
      },
    ],
  },
  {
    role: 'tool' as const,
    content: [
      {
        type: 'tool-result' as const,
        toolCallId: id,
        toolName,
        output: { type: 'text' as const, value: result },
      },
    ],
  },
];

describe('memoryPromptProcessors', () => {
  it('filters the bulky tools, then limits the prompt', () => {
    const [filter, limiter] = memoryPromptProcessors();
    expect(filter).toBeInstanceOf(ToolCallFilter);
    expect(limiter).toBeInstanceOf(TokenLimiterProcessor);
    expect((limiter as TokenLimiterProcessor).getMaxTokens()).toBe(
      CHAT_PROMPT_TOKEN_LIMIT,
    );
    expect(BULKY_HISTORY_TOOLS).toEqual(['web_fetch', 'web_search']);
  });

  const history = [
    { role: 'user' as const, content: 'Read the page.' },
    ...toolTurn('fetch-1', 'web_fetch', 'PAGE BODY '.repeat(50)),
    { role: 'assistant' as const, content: 'The page is about agents.' },
    ...toolTurn('task-1', 'ask_user', 'USER ANSWER'),
    { role: 'user' as const, content: 'Thanks. Summarize again?' },
  ];

  it('drops old web_fetch results from the prompt but keeps other tools', async () => {
    const { agent, prompts } = promptCapturingAgent(memoryPromptProcessors());
    await agent.generate(history);

    const prompt = JSON.stringify(prompts.at(-1));
    expect(prompt).not.toContain('PAGE BODY');
    expect(prompt).toContain('USER ANSWER');
    expect(prompt).toContain('The page is about agents.');
    expect(prompt).toContain('Summarize again?');
  });

  it('sends the page body when no processors run (control)', async () => {
    const { agent, prompts } = promptCapturingAgent([]);
    await agent.generate(history);
    expect(JSON.stringify(prompts.at(-1))).toContain('PAGE BODY');
  });

  it('trims the oldest messages once the prompt is over the limit', async () => {
    const { agent, prompts } = promptCapturingAgent([
      new TokenLimiterProcessor({ limit: 300, trimMode: 'contiguous' }),
    ]);
    await agent.generate([
      { role: 'user', content: `OLDEST ${'filler '.repeat(400)}` },
      { role: 'assistant', content: 'Noted.' },
      { role: 'user', content: 'LATEST question?' },
    ]);

    const prompt = JSON.stringify(prompts.at(-1));
    expect(prompt).not.toContain('OLDEST');
    expect(prompt).toContain('LATEST question?');
  });
});
