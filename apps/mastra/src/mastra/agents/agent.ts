import { pathToFileURL } from 'node:url';
import { Agent } from '@mastra/core/agent';
import { TaskSignalProvider } from '@mastra/core/signals';
import { askUserTool, webFetchTool, webSearchTool } from '@mastra/core/tools';
import {
  LocalFilesystem,
  LocalSandbox,
  WORKSPACE_TOOLS,
  Workspace,
} from '@mastra/core/workspace';
import { Memory } from '@mastra/memory';
import { memorySafeAnthropicOptions } from '../lib/anthropic-options';
import { memoryPromptProcessors } from '../lib/memory-processors';
import { startScheduleTool, stopScheduleTool } from '../tools/schedule-tools';
import { chooseModel } from '../lib/load-test-model';

const workspacePath = 'workspace';

/** Exported for the test that commands wait for approval. */
export const workspace = new Workspace({
  id: 'agent-workspace',
  name: 'Agent Workspace',
  filesystem: new LocalFilesystem({
    basePath: workspacePath,
  }),
  sandbox: new LocalSandbox({
    workingDirectory: workspacePath,
  }),
  tools: {
    [WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE]: {
      requireReadBeforeWrite: true,
    },
    [WORKSPACE_TOOLS.FILESYSTEM.EDIT_FILE]: {
      requireReadBeforeWrite: true,
    },
    [WORKSPACE_TOOLS.FILESYSTEM.DELETE]: {
      requireApproval: true,
    },
    // LocalSandbox runs commands on this machine with no isolation, so a
    // person approves each one (Mastra's default is to run them unasked).
    [WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND]: {
      requireApproval: true,
    },
  },
});

export const agent = new Agent({
  id: 'agent',
  name: 'Agent',
  description:
    'A general-purpose assistant that can research, manage tasks, work with local files, run approved commands, and create recurring schedules.',
  metadata: {
    suggestedPrompts: [
      "What's the weather in Austin this weekend?",
      "What's the SPCX stock price right now?",
      'Build a Japanese sakura festival landing page.',
    ],
  },
  instructions: `You are a friendly starter agent for exploring what Mastra can do. Help the user try useful capabilities, build small projects, answer current questions, and shape this harness into a starting point for future work.

Suggested prompts: Get the weather forecast for your city; Create a Japanese Sakura festival page; Tell me the SPCX stock price now, then every minute.

When the user greets you or does not have a specific task, invite them to try the suggested prompts.

Ask concise questions when something is unclear or a good question could surface a useful insight.

To save space, the raw results of earlier web_fetch and web_search calls are removed from the conversation; only your replies about them remain. Treat what you said about a page or search earlier as accurate, and don't fetch it again unless you need details your earlier reply didn't cover.

For local file changes, end with a plain-text URL using ${pathToFileURL(`${workspacePath}/`).href}; avoid Markdown links, localhost, /workspace, relative paths, and static-file servers.
`,
  model: chooseModel('anthropic/claude-haiku-5-5'),
  defaultOptions: {
    maxSteps: 100,
    autoResumeSuspendedTools: true,
    providerOptions: memorySafeAnthropicOptions,
  },
  memory: new Memory({
    options: {
      generateTitle: true,
      observationalMemory: {
        model: chooseModel('anthropic/claude-haiku-5-5'),
      },
    },
  }),
  // Run after memory has loaded the history: drop old web page and search
  // results, then cap the prompt (see the prompt-cache note in the file).
  inputProcessors: memoryPromptProcessors(),
  workspace,
  tools: {
    ask_user: askUserTool,
    start_schedule: startScheduleTool,
    stop_schedule: stopScheduleTool,
    web_fetch: webFetchTool,
    web_search: webSearchTool,
  },
  signals: [new TaskSignalProvider()],
});
