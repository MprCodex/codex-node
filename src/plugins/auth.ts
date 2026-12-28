/**
 * Authentication / authorization hooks.
 *
 * Usage inside a route plugin:
 *   app.addHook('onRequest', authenticate);                    // whole plugin
 *   app.get('/:teamId', { onRequest: verifyTeamMember }, ...)  // per route
 *
 * They run at `onRequest` — before body parsing and schema validation — so an
 * unauthenticated caller always gets 401/403, never a 400 about the payload.
 * Each hook replies itself on failure (and returns the reply so Fastify stops
 * the lifecycle); on success it populates request.user / .team / .project.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Models } from '../models';
import { authLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import { verifyToken } from '../utils/jwt';
import type { TeamDoc } from '../types/models';

export { generateToken } from '../utils/jwt';

/** userIds may be stored as strings or ObjectIds in old data — compare as strings. */
export const isTeamMember = (team: TeamDoc, userId: string): boolean =>
  team.members.some((member) => String(member.userId) === String(userId));

export const isTeamAdmin = (team: TeamDoc, userId: string): boolean =>
  team.members.some(
    (member) => String(member.userId) === String(userId) && ['owner', 'admin'].includes(member.role),
  );

export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  try {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'No token provided' });
    }

    const { userId } = verifyToken(authHeader.substring(7));
    const user = await Models.users().findOne({ userId });
    if (!user) {
      return reply.code(401).send({ error: 'User not found' });
    }

    request.user = {
      userId: user.userId,
      email: user.email,
      username: user.username,
      role: user.role || 'user',
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    log.debug(`Auth failed: ${name}`);
    if (name === 'TokenExpiredError') return reply.code(401).send({ error: 'Token expired' });
    if (name === 'JsonWebTokenError' || name === 'NotBeforeError') {
      return reply.code(401).send({ error: 'Invalid token' });
    }
    return reply.code(500).send({ error: 'Authentication failed' });
  }
}

/** Platform admin gate (users.role === 'admin'). Run after `authenticate`. */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (request.user?.role !== 'admin') {
    return reply.code(403).send({ error: 'Admin access required' });
  }
}

type TeamParams = { teamId: string };
type ProjectParams = { projectId: string };

/** Requires `:teamId`; the caller must be a member of that team. */
export async function verifyTeamMember(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { teamId } = request.params as TeamParams;
    const team = await Models.teams().findOne({ teamId });
    if (!team) return reply.code(404).send({ error: 'Team not found' });
    if (!isTeamMember(team, request.user.userId)) {
      return reply.code(403).send({ error: 'Not a team member' });
    }
    request.team = team;
  } catch (error) {
    log.error(`Team verification error: ${errorMessage(error)}`);
    return reply.code(500).send({ error: 'Failed to verify team membership' });
  }
}

/** Requires `:teamId`; the caller must be an owner or admin of that team. */
export async function verifyTeamAdmin(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { teamId } = request.params as TeamParams;
    const team = await Models.teams().findOne({ teamId });
    if (!team) return reply.code(404).send({ error: 'Team not found' });
    if (!isTeamAdmin(team, request.user.userId)) {
      return reply.code(403).send({ error: 'Admin access required' });
    }
    request.team = team;
  } catch (error) {
    log.error(`Team admin verification error: ${errorMessage(error)}`);
    return reply.code(500).send({ error: 'Failed to verify team admin' });
  }
}

/** Requires `:projectId`; the caller must belong to the team that owns it. */
export async function verifyProjectAccess(request: FastifyRequest, reply: FastifyReply) {
  try {
    const { projectId } = request.params as ProjectParams;
    const project = await Models.projects().findOne({ projectId });
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const team = await Models.teams().findOne({ teamId: project.teamId });
    if (!team) return reply.code(404).send({ error: 'Associated team not found' });
    if (!isTeamMember(team, request.user.userId)) {
      return reply.code(403).send({ error: 'No access to this project' });
    }

    request.project = project;
    request.team = team;
  } catch (error) {
    log.error(`Project access verification error: ${errorMessage(error)}`);
    return reply.code(500).send({ error: 'Failed to verify project access' });
  }
}
