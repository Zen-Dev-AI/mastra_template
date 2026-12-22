import type { MemoryStorage } from '@mastra/core/storage';
import { InMemoryStore } from '@mastra/core/storage';
import type { MemoryWriteCheck } from './guard';
import { type UserMemoryStore, userMemoryStoreFrom } from './store';

/** A user-memory store over Mastra's in-memory storage (no Postgres). */
export async function inMemoryUserMemoryStore(): Promise<{
  store: UserMemoryStore;
  memory: MemoryStorage;
}> {
  const storage = new InMemoryStore();
  const memory = await storage.getStore('memory');
  if (!memory) {
    throw new Error('InMemoryStore has no memory domain.');
  }
  return { store: userMemoryStoreFrom(memory), memory };
}

/** A write check that lets everything through (the guards are tested apart). */
export const allowAll: MemoryWriteCheck = async () => ({ ok: true });
