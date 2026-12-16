import type { ChatAgentId } from '@repo/contracts/mastra';

const key = (agentId: ChatAgentId) => `zen-dev:chat-thread:${agentId}`;

/** The browser's current thread with an agent, created on first use. */
export function getCurrentThreadId(agentId: ChatAgentId): string {
  return localStorage.getItem(key(agentId)) ?? startNewThread(agentId);
}

/** Starts a new conversation; the old thread stays in Mastra memory. */
export function startNewThread(agentId: ChatAgentId): string {
  const threadId = crypto.randomUUID();
  localStorage.setItem(key(agentId), threadId);
  return threadId;
}
