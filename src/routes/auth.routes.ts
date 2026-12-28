import bcrypt from 'bcryptjs';
import { MongoServerError } from 'mongodb';
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { v4 as uuidv4 } from 'uuid';
import validator from 'validator';
import { Models } from '../models';
import { authenticate, generateToken } from '../plugins/auth';
import { errorMessage } from '../utils/errors';
import { authLogger as log } from '../utils/logger';
import type { UserDoc } from '../types/models';

// Real bcrypt output of "*" (cost 10) — compared against when the email is
// unknown so response timing doesn't reveal which emails exist (AUDIT-016).
const DUMMY_HASH = '$2a$10$Cw7aVm4Bh1KhQp3GRqM6PuXKTAeMSFqo0bNb5O1k9B0qQdK0kqU3K';

/** Same canonical form express-validator's normalizeEmail() stored for existing users. */
const normalizeEmail = (email: string): string => validator.normalizeEmail(email) || email;

/** Unique-index violation (users.email / users.username) — a concurrent request won the race. */
const isDuplicateKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000;

const Email = Type.String({ format: 'email', maxLength: 254 });

const RegisterBody = Type.Object({
  email: Email,
  username: Type.String(),
  password: Type.String({ minLength: 6, maxLength: 200 }),
});

const LoginBody = Type.Object({
  email: Email,
  password: Type.String({ minLength: 1 }),
});

const UpdateProfileBody = Type.Object({ username: Type.String() }); // 3-30 chars after trim, checked in the handler

const ChangePasswordBody = Type.Object({
  currentPassword: Type.String({ minLength: 1, maxLength: 200 }),
  newPassword: Type.String({ minLength: 6, maxLength: 200 }),
});

const authRoutes: FastifyPluginAsyncTypebox = async (app) => {
  /** POST /api/auth/register — create an account. */
  app.post(
    '/register',
    {
      // AUDIT-018 — brute-force / enumeration limits, keyed on IP.
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: { tags: ['auth'], security: [], body: RegisterBody },
    },
    async (request, reply) => {
      try {
        const email = normalizeEmail(request.body.email);
        const username = request.body.username.trim();
        const { password } = request.body;

        if (username.length < 3 || username.length > 30) {
          return reply.code(400).send({ error: 'Username must be 3-30 characters', code: 'VALIDATION_ERROR' });
        }

        const existingUser = await Models.users().findOne({ $or: [{ email }, { username }] });
        if (existingUser) {
          return reply.code(409).send({
            error: 'User already exists',
            field: existingUser.email === email ? 'email' : 'username',
          });
        }

        const userId = uuidv4();
        const newUser: UserDoc = {
          userId,
          email,
          username,
          passwordHash: await bcrypt.hash(password, 10),
          createdAt: new Date(),
          lastLogin: new Date(),
        };
        await Models.users().insertOne(newUser);

        return reply.code(201).send({
          message: 'User registered successfully',
          token: generateToken(userId),
          user: { userId, email, username },
        });
      } catch (error) {
        if (isDuplicateKey(error)) return reply.code(409).send({ error: 'User already exists' });
        log.error(`Registration error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Registration failed' });
      }
    },
  );

  /** POST /api/auth/login */
  app.post(
    '/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { tags: ['auth'], security: [], body: LoginBody },
    },
    async (request, reply) => {
      try {
        const email = normalizeEmail(request.body.email);
        const user = await Models.users().findOne({ email });

        // Always run bcrypt, against the real hash or the dummy one.
        const bcryptOk = await bcrypt.compare(request.body.password, user ? user.passwordHash : DUMMY_HASH);
        if (!user || !bcryptOk) {
          return reply.code(401).send({ error: 'Invalid credentials' });
        }

        await Models.users().updateOne({ userId: user.userId }, { $set: { lastLogin: new Date() } });

        return {
          message: 'Login successful',
          token: generateToken(user.userId),
          user: { userId: user.userId, email: user.email, username: user.username },
        };
      } catch (error) {
        log.error(`Login error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Login failed' });
      }
    },
  );

  /** GET /api/auth/me — current user (without the password hash). */
  app.get('/me', { onRequest: authenticate, schema: { tags: ['auth'] } }, async (request, reply) => {
    try {
      const user = await Models.users().findOne(
        { userId: request.user.userId },
        { projection: { passwordHash: 0 } },
      );
      if (!user) return reply.code(404).send({ error: 'User not found' });
      return { user };
    } catch (error) {
      log.error(`Get user error: ${errorMessage(error)}`);
      return reply.code(500).send({ error: 'Failed to get user info' });
    }
  });

  /** PATCH /api/auth/me — change the display name. */
  app.patch(
    '/me',
    { onRequest: authenticate, schema: { tags: ['auth'], summary: 'Update own profile', body: UpdateProfileBody } },
    async (request, reply) => {
      try {
        const { userId, email } = request.user;
        const username = request.body.username.trim();
        if (username.length < 3 || username.length > 30) {
          return reply.code(400).send({ error: 'Username must be 3-30 characters', code: 'VALIDATION_ERROR' });
        }

        // Uniqueness is enforced by the users.username index (no check-then-write race).
        await Models.users().updateOne({ userId }, { $set: { username } });

        return { message: 'Profile updated', user: { userId, email, username } };
      } catch (error) {
        if (isDuplicateKey(error)) return reply.code(409).send({ error: 'Username already taken' });
        log.error(`Update profile error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to update profile' });
      }
    },
  );

  /** POST /api/auth/change-password */
  app.post(
    '/change-password',
    {
      onRequest: authenticate,
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: { tags: ['auth'], summary: 'Change own password', body: ChangePasswordBody },
    },
    async (request, reply) => {
      try {
        const { userId } = request.user;
        const user = await Models.users().findOne({ userId });

        // Always run bcrypt, as in /login.
        const bcryptOk = await bcrypt.compare(request.body.currentPassword, user ? user.passwordHash : DUMMY_HASH);
        if (!user || !bcryptOk) {
          return reply.code(401).send({ error: 'Current password is incorrect' });
        }

        // ponytail: already-issued JWTs stay valid until they expire; add a token version to the user if revocation is needed.
        await Models.users().updateOne(
          { userId },
          { $set: { passwordHash: await bcrypt.hash(request.body.newPassword, 10) } },
        );

        return { message: 'Password updated' };
      } catch (error) {
        log.error(`Change password error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to change password' });
      }
    },
  );
};

export default authRoutes;
