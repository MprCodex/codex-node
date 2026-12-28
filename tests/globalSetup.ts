/**
 * Runs once in the main process: probes the throwaway test MongoDB, wipes the
 * test database, and tells the workers whether integration suites can run.
 */
import { MongoClient } from 'mongodb';
import type { TestProject } from 'vitest/node';

// Hard-coded on purpose — never derived from the environment / .env.
const TEST_MONGO_URI = 'mongodb://127.0.0.1:27018';
const TEST_DB = 'codex_test';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUp: boolean;
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const client = new MongoClient(TEST_MONGO_URI, { serverSelectionTimeoutMS: 1500 });
  let mongoUp = false;
  try {
    await client.connect();
    await client.db(TEST_DB).dropDatabase();
    mongoUp = true;
  } catch {
    console.warn(`[tests] MongoDB not reachable at ${TEST_MONGO_URI} — integration suites will be skipped`);
  } finally {
    await client.close().catch(() => undefined);
  }
  project.provide('mongoUp', mongoUp);
}
