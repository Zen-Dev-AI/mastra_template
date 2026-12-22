import {
  emptyUserMemory,
  USER_MEMORY_SCHEMA_VERSION,
  type UserMemory,
  UserMemorySchema,
  type UserMemoryV1,
  UserMemoryV1Schema,
} from './schema';

/** v1 to v2: group the enum settings, rename the lists and their fields. */
export function migrateV1ToV2(v1: UserMemoryV1): UserMemory {
  return {
    schemaVersion: 2,
    preferences: {
      ...(v1.answerLength && { answerLength: v1.answerLength }),
      ...(v1.answerFormat && { answerFormat: v1.answerFormat }),
    },
    interests: v1.topics.map(({ name, classification }) => ({
      topic: name,
      classification,
    })),
    corrections: v1.corrections.map(({ text, ...rest }) => ({
      ...rest,
      statement: text,
    })),
  };
}

/**
 * One step per old version: each parses its own schema and returns the
 * current one. A future v3 adds a 2-to-3 step and makes step 1 chain into it.
 */
const MIGRATIONS: Record<number, (value: unknown) => UserMemory> = {
  1: (value) => migrateV1ToV2(UserMemoryV1Schema.parse(value)),
};

/**
 * How a stored record was read:
 * - `empty`: nothing stored yet.
 * - `current`: already on the current schema.
 * - `migrated`: on an older schema, upgraded on read.
 * - `invalid`: not JSON, an unknown version, or fails its schema. Recall
 *   treats it as empty; it is left in storage for a person to look at.
 */
export type StoredMemoryStatus = 'empty' | 'current' | 'migrated' | 'invalid';

export interface ReadUserMemory {
  memory: UserMemory;
  status: StoredMemoryStatus;
  /** The version the record was stored with, or null if none/unknown. */
  storedVersion: number | null;
  /** Why an invalid record was rejected. */
  error?: string;
}

/**
 * Upgrades a stored record of any known version to the current schema.
 * Pure: no storage, no clock, no ids, so running it again on its own output
 * returns the same record (it is idempotent).
 */
export function readStoredUserMemory(
  raw: string | null | undefined,
): ReadUserMemory {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { memory: emptyUserMemory(), status: 'empty', storedVersion: null };
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return invalid(null, 'Stored memory is not JSON.');
  }

  const version =
    typeof value === 'object' &&
    value !== null &&
    'schemaVersion' in value &&
    typeof value.schemaVersion === 'number'
      ? value.schemaVersion
      : null;

  if (version === USER_MEMORY_SCHEMA_VERSION) {
    const parsed = UserMemorySchema.safeParse(value);
    return parsed.success
      ? { memory: parsed.data, status: 'current', storedVersion: version }
      : invalid(version, parsed.error.message);
  }

  const migrate = version === null ? undefined : MIGRATIONS[version];
  if (!migrate) {
    return invalid(version, `Unknown memory schema version: ${version}.`);
  }
  try {
    return {
      memory: UserMemorySchema.parse(migrate(value)),
      status: 'migrated',
      storedVersion: version,
    };
  } catch (error) {
    return invalid(
      version,
      error instanceof Error ? error.message : String(error),
    );
  }
}

function invalid(storedVersion: number | null, error: string): ReadUserMemory {
  return {
    memory: emptyUserMemory(),
    status: 'invalid',
    storedVersion,
    error,
  };
}

/** The JSON stored for a record (validated, so nothing invalid is written). */
export function serializeUserMemory(memory: UserMemory): string {
  return JSON.stringify(UserMemorySchema.parse(memory));
}
