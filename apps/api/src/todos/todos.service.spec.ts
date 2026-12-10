import { NotFoundException } from '@nestjs/common';
import { todos } from '@repo/db';
import { createTestDb, type TestDb } from '@repo/db/testing';
import { createMockTodoRecord } from './todos.factory.js';
import { TodosService } from './todos.service.js';

// Runs real SQL against an in-memory Postgres (PGlite) with all migrations
// applied, so no Docker or running database is needed.

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('TodosService', () => {
  let testDb: TestDb;
  let service: TodosService;

  beforeAll(async () => {
    testDb = await createTestDb();
    service = new TodosService(testDb.db);
  });

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.reset();
  });

  it('lists todos newest first with ISO-serialized timestamps', async () => {
    await testDb.db.insert(todos).values([
      createMockTodoRecord({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Older',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
      createMockTodoRecord({
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Newer',
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
      }),
    ]);

    const result = await service.list();

    expect(result.todos.map((t) => t.title)).toEqual(['Newer', 'Older']);
    expect(result.todos[0]?.createdAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('creates a todo with database defaults and normalizes empty description to null', async () => {
    const { todo } = await service.create({
      title: 'Buy milk',
      description: '',
    });

    expect(todo).toMatchObject({
      title: 'Buy milk',
      description: null,
      completed: false,
    });
    expect(todo.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await service.getById(todo.id)).toEqual({ todo });
  });

  it('updates only the provided fields and bumps updatedAt', async () => {
    const { todo } = await service.create({
      title: 'Write tests',
      description: 'With PGlite',
    });

    const { todo: updated } = await service.update(todo.id, {
      completed: true,
    });

    expect(updated).toMatchObject({
      title: 'Write tests',
      description: 'With PGlite',
      completed: true,
    });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(
      Date.parse(todo.updatedAt),
    );
  });

  it('removes a todo and returns success with its id', async () => {
    const { todo } = await service.create({ title: 'Temporary' });

    await expect(service.remove(todo.id)).resolves.toEqual({
      success: true,
      id: todo.id,
    });
    await expect(service.list()).resolves.toEqual({ todos: [] });
  });

  it.each([
    ['getById', () => service.getById(MISSING_ID)],
    ['update', () => service.update(MISSING_ID, { completed: true })],
    ['remove', () => service.remove(MISSING_ID)],
  ])('%s throws NotFoundException for a missing todo', async (_, call) => {
    await expect(call()).rejects.toThrow(NotFoundException);
  });
});
