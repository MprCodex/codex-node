/** Pure-logic tests: no database, no network, no Docker. */
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scrubSecrets } from '../../src/ai-modules/core/sanitizer';
import { buildIceServers } from '../../src/routes/rtc.routes';
import fileService from '../../src/services/fileService';
import { resolveWorkingDir } from '../../src/sockets/socketState';
import {
  AppError,
  AuthenticationError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PathTraversalError,
  ServiceUnavailableError,
  ValidationError,
  normalizeError,
} from '../../src/utils/errors';

describe('normalizeError', () => {
  it('passes AppError instances through untouched', () => {
    const original = new PathTraversalError('../x');
    expect(normalizeError(original)).toBe(original);
  });

  it.each([
    ['Mongo duplicate key', { code: 11000, message: 'E11000 dup' }, ConflictError, 409, 'CONFLICT'],
    ['ValidationError by name', { name: 'ValidationError', message: 'bad field' }, ValidationError, 400, 'VALIDATION_ERROR'],
    ['JsonWebTokenError', { name: 'JsonWebTokenError', message: 'jwt malformed' }, AuthenticationError, 401, 'AUTHENTICATION_ERROR'],
    ['TokenExpiredError', { name: 'TokenExpiredError', message: 'jwt expired' }, AuthenticationError, 401, 'AUTHENTICATION_ERROR'],
    ['ENOENT', { code: 'ENOENT' }, NotFoundError, 404, 'NOT_FOUND'],
    ['EACCES', { code: 'EACCES' }, ForbiddenError, 403, 'FORBIDDEN'],
    ['ENOSPC', { code: 'ENOSPC' }, ServiceUnavailableError, 503, 'SERVICE_UNAVAILABLE'],
  ] as const)('maps %s', (_label, input, ErrorClass, statusCode, code) => {
    const result = normalizeError(input);
    expect(result).toBeInstanceOf(ErrorClass);
    expect(result).toMatchObject({ statusCode, code });
  });

  it('keeps framework 4xx errors (status, code and message)', () => {
    const result = normalizeError({ statusCode: 415, code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', message: 'Unsupported Media Type' });
    expect(result).toMatchObject({ statusCode: 415, code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE', message: 'Unsupported Media Type' });
    // A numeric / missing code falls back to BAD_REQUEST.
    expect(normalizeError({ statusCode: 400, message: 'nope' }).code).toBe('BAD_REQUEST');
  });

  it('turns everything else into a 500 INTERNAL_ERROR, including non-objects', () => {
    expect(normalizeError(new Error('boom'))).toMatchObject({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'boom' });
    expect(normalizeError('just a string')).toMatchObject({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'just a string' });
    expect(normalizeError(null)).toBeInstanceOf(AppError);
    // A 5xx statusCode on a foreign error is not trusted as a client error.
    expect(normalizeError({ statusCode: 502, message: 'upstream' })).toMatchObject({ statusCode: 500 });
  });

  it('hides the message of unexpected errors in production', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(normalizeError(new Error('secret db detail')).message).toBe('Internal server error');
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});

describe('buildIceServers', () => {
  const KEYS = ['STUN_URLS', 'TURN_URLS', 'TURN_SECRET', 'TURN_USERNAME', 'TURN_CREDENTIAL', 'TURN_CREDENTIAL_TTL_SECONDS'];
  afterEach(() => {
    for (const key of KEYS) process.env[key] = '';
  });

  it('defaults to public STUN only, ttl 3600', () => {
    expect(buildIceServers('user-1')).toEqual({
      iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
      ttl: 3600,
    });
  });

  it('issues time-limited coturn credentials (use-auth-secret HMAC-SHA1)', () => {
    process.env.STUN_URLS = 'stun:a.example:3478';
    process.env.TURN_URLS = 'turn:t.example:3478, turns:t.example:5349';
    process.env.TURN_SECRET = 's3cret';
    // Static credentials are ignored when a secret is configured.
    process.env.TURN_USERNAME = 'static';
    process.env.TURN_CREDENTIAL = 'static';

    const { iceServers, ttl } = buildIceServers('user-1', 1_700_000_000_000);
    expect(ttl).toBe(3600);
    expect(iceServers).toEqual([
      { urls: ['stun:a.example:3478'] },
      {
        urls: ['turn:t.example:3478', 'turns:t.example:5349'],
        username: '1700003600:user-1', // <expiry unix seconds>:<userId>
        credential: 'D/3A4z6ImTw+jB+qL+7PTELkgCk=', // base64(HMAC-SHA1('s3cret', username))
      },
    ]);
  });

  it('honours a custom TTL in the expiry', () => {
    process.env.TURN_URLS = 'turn:t.example:3478';
    process.env.TURN_SECRET = 's3cret';
    process.env.TURN_CREDENTIAL_TTL_SECONDS = '60';
    const { iceServers, ttl } = buildIceServers('u', 1_700_000_000_000);
    expect(ttl).toBe(60);
    expect(iceServers[1]?.username).toBe('1700000060:u');
  });

  it('falls back to static TURN credentials, and omits TURN when it has none', () => {
    process.env.TURN_URLS = 'turn:t.example:3478';
    expect(buildIceServers('u').iceServers).toHaveLength(1);

    process.env.TURN_USERNAME = 'bob';
    process.env.TURN_CREDENTIAL = 'pw';
    expect(buildIceServers('u').iceServers[1]).toEqual({ urls: ['turn:t.example:3478'], username: 'bob', credential: 'pw' });
  });
});

describe('resolveWorkingDir (AUDIT-013)', () => {
  it.each([
    [null, undefined, '/workspace'],
    ['/workspace/src', '', '/workspace'],
    ['/workspace/src', '~', '/workspace'],
    ['/workspace', 'src', '/workspace/src'],
    [null, 'src/lib', '/workspace/src/lib'],
    ['/workspace/src', '..', '/workspace'],
    ['/workspace/a', '../b', '/workspace/b'],
    ['/workspace', '/workspace/a/../b/', '/workspace/b/'],
    // escapes → reset to the workspace root
    ['/workspace', '..', '/workspace'],
    ['/workspace/a', '../../etc', '/workspace'],
    ['/workspace', '/etc', '/workspace'],
    ['/workspace', '/', '/workspace'],
    ['/workspace', '/workspace/../etc/passwd', '/workspace'],
    // sibling directory sharing the prefix — the original startsWith() bug
    ['/workspace', '/workspace2', '/workspace'],
    ['/workspace', '../workspace-evil/x', '/workspace'],
  ])('cwd=%j cd %j → %s', (current, target, expected) => {
    expect(resolveWorkingDir(current, target)).toBe(expected);
  });
});

describe('fileService.validateFilePath', () => {
  const projectDir = '/srv/projects/team-1/proj-1';

  it('accepts a normal relative path', () => {
    expect(fileService.validateFilePath('src/index.ts', projectDir)).toEqual({
      valid: true,
      fullPath: path.join(projectDir, 'src/index.ts'),
      safePath: 'src/index.ts',
      projectDir,
    });
  });

  it('rejects absolute paths outside the project', () => {
    for (const evil of ['/etc/passwd', '/srv/projects/team-1/proj-10/secret', '/srv/projects/team-1']) {
      expect(fileService.validateFilePath(evil, projectDir)).toEqual({
        valid: false,
        error: 'Invalid file path: access denied',
      });
    }
  });

  it('never lets ../ sequences resolve outside the project directory', () => {
    for (const evil of ['../../etc/passwd', '..', 'a/../../../etc/shadow', '../proj-10/secret', 'a/b/../../../../x']) {
      const result = fileService.validateFilePath(evil, projectDir);
      // Leading ../ is stripped, so the path is either refused or pinned inside.
      if (result.valid) {
        expect(result.fullPath === projectDir || result.fullPath.startsWith(`${projectDir}/`)).toBe(true);
        expect(result.safePath.startsWith('..')).toBe(false);
      }
    }
    expect(fileService.validateFilePath('../../etc/passwd', projectDir)).toMatchObject({
      valid: true,
      fullPath: `${projectDir}/etc/passwd`,
    });
  });

  it('rejects null bytes, shell metacharacters (AUDIT-009) and non-strings', () => {
    expect(fileService.validateFilePath('a\0.txt', projectDir)).toMatchObject({ valid: false });
    for (const evil of ['a;rm -rf x', '$(id)', 'a`id`', 'a|b', 'a&b', 'a>b', "a'b", 'a"b', 'a\nb']) {
      expect(fileService.validateFilePath(evil, projectDir)).toEqual({
        valid: false,
        error: 'Invalid file path: shell metacharacters not allowed',
      });
    }
    for (const notAPath of [undefined, null, '', 42, ['a'], { path: 'a' }]) {
      expect(fileService.validateFilePath(notAPath, projectDir)).toEqual({ valid: false, error: 'Filepath is required' });
    }
  });
});

describe('scrubSecrets', () => {
  it('redacts the value of key-like assignments but keeps the label', () => {
    expect(scrubSecrets('const api_key = "abcdefghijklmnop1234";')).toBe('const api_key = "[REDACTED]";');
    expect(scrubSecrets("client_secret: 'ZYXWVUTSRQPONMLK9876'")).toBe("client_secret: '[REDACTED]'");
  });

  it('redacts Bearer tokens, PEM blocks and AWS keys anywhere in the text', () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.payload.signature';
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----';
    const input = `line one\nAuthorization: Bearer ${token}\n${pem}\naws = AKIAIOSFODNN7EXAMPLE // trailing`;
    const output = scrubSecrets(input);

    expect(output).toBe('line one\nAuthorization: [REDACTED]\n[REDACTED]\naws = [REDACTED] // trailing');
    for (const secret of [token, 'MIIEvQIBADANBg', 'AKIAIOSFODNN7EXAMPLE']) expect(output).not.toContain(secret);
  });

  it('leaves ordinary code and falsy input alone', () => {
    const code = 'const apiKey = process.env.API_KEY;\nconst short = "abc";';
    expect(scrubSecrets(code)).toBe(code);
    expect(scrubSecrets('')).toBe('');
  });
});
