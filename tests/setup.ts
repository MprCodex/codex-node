/**
 * Runs in every test worker BEFORE the test file (and therefore before any
 * src module) is imported. src/config/env.ts loads dotenv, which never
 * overrides a variable that already exists — so everything that must not come
 * from the developer's .env is pinned here.
 */
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
// The ONLY database tests may touch: the throwaway local instance.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27018';
process.env.MONGODB_DB_NAME = 'codex_test';
process.env.JWT_SECRET = 'test-secret';

// "Cleared" = set to empty, not deleted: a deleted key would be re-filled by dotenv.
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.GROQ_API_KEY = '';

// Keep behaviour independent of whatever else .env carries.
process.env.PROJECTS_DIR = path.join(os.tmpdir(), 'codex-test-projects');
process.env.PROJECTS_BASE_PATH = '';
process.env.LAST_USER_CONTAINER_STOP_DELAY_MS = '0';
process.env.ENABLE_API_DOCS = 'true';
process.env.CORS_ALLOW_ALL = '';
process.env.REQUEST_BODY_LIMIT = '';
for (const key of ['STUN_URLS', 'TURN_URLS', 'TURN_SECRET', 'TURN_USERNAME', 'TURN_CREDENTIAL', 'TURN_CREDENTIAL_TTL_SECONDS']) {
  process.env[key] = '';
}
