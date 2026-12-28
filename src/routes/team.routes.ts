import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { v4 as uuidv4 } from 'uuid';
import validator from 'validator';
import { Models } from '../models';
import { authenticate, verifyTeamAdmin, verifyTeamMember } from '../plugins/auth';
import { errorMessage } from '../utils/errors';
import { createLogger } from '../utils/logger';
import type { AppServer } from '../types/socket';
import type { TeamDoc, TeamMember } from '../types/models';

const log = createLogger('TeamAPI');

/** A team member with display fields joined in from the users collection (null when the user is gone). */
export type HydratedTeamMember = Omit<TeamMember, 'username' | 'email'> & {
  username: string | null;
  email: string | null;
};

/** Same canonical form express-validator's normalizeEmail() stored for existing users. */
const normalizeEmail = (email: string): string => validator.normalizeEmail(email) || email;

// Same 400 shape as the central validation handler; `errors` is the key the original API sent.
const validationError = (path: string, error: string) => ({
  error,
  code: 'VALIDATION_ERROR',
  errors: [{ path, msg: error }],
});
const NAME_ERROR = validationError('name', 'Team name must be 3-50 characters');
const validName = (name: string): boolean => name.length >= 3 && name.length <= 50;

const TeamParams = Type.Object({ teamId: Type.String() });
const MemberParams = Type.Object({ teamId: Type.String(), userId: Type.String() });

// Length is checked in the handler because it applies after trim.
const CreateTeamBody = Type.Object({ name: Type.String() });

const AddMemberBody = Type.Object({
  userEmail: Type.String({ format: 'email' }),
  role: Type.Optional(Type.Union([Type.Literal('member'), Type.Literal('admin')])),
});

/**
 * Hydrate team members with username and email from the users collection.
 * The DB only stores userId, role, joinedAt — this adds the display fields.
 */
export async function hydrateTeamMembers<T extends TeamDoc>(
  team: T,
): Promise<T | (Omit<T, 'members'> & { members: HydratedTeamMember[] })> {
  if (!team || !team.members || team.members.length === 0) return team;

  const userIds = team.members.map((m) => m.userId);
  const users = await Models.users()
    .find({ userId: { $in: userIds } })
    .project<{ userId: string; username?: string; email?: string }>({ userId: 1, username: 1, email: 1 })
    .toArray();

  const userMap = new Map(users.map((u) => [u.userId, u]));

  return {
    ...team,
    members: team.members.map((m) => {
      const user = userMap.get(m.userId);
      return {
        ...m,
        username: user?.username ?? null,
        email: user?.email ?? null,
      };
    }),
  };
}

const UpdateRoleBody = Type.Object({
  role: Type.Union([Type.Literal('member'), Type.Literal('admin')]),
});

/**
 * Disconnect a user's live sockets that are inside one of this team's projects.
 * Membership is only checked at join-project, so without this a removed member
 * would keep receiving the room's edits, chat and call signaling until they left.
 */
function evictFromTeamRooms(io: AppServer, teamId: string, userId: string): void {
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.teamId === teamId && String(socket.data.userId) === String(userId)) {
      socket.disconnect(true);
    }
  }
}

const teamRoutes: FastifyPluginAsyncTypebox = async (app) => {
  // All routes require authentication
  app.addHook('onRequest', authenticate);

  /** POST /api/teams — create a new team. */
  app.post(
    '/',
    { schema: { tags: ['teams'], summary: 'Create a new team', body: CreateTeamBody } },
    async (request, reply) => {
      try {
        const name = request.body.name.trim();
        if (!validName(name)) return reply.code(400).send(NAME_ERROR);

        const { userId } = request.user;

        const teamId = uuidv4();
        const team: TeamDoc = {
          teamId,
          name,
          members: [
            {
              userId,
              role: 'owner',
              joinedAt: new Date(),
            },
          ],
          projects: [],
          createdAt: new Date(),
          lastActive: new Date(),
        };

        // insertOne adds `_id` to `team`, which the response carries (as before).
        await Models.teams().insertOne(team);

        return reply.code(201).send({
          message: 'Team created successfully',
          // Hydrate owner's username/email before responding
          team: await hydrateTeamMembers(team),
        });
      } catch (error) {
        log.error(`Create team error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to create team' });
      }
    },
  );

  /** GET /api/teams — all teams for the current user. */
  app.get('/', { schema: { tags: ['teams'], summary: 'List teams of the current user' } }, async (request, reply) => {
    try {
      const { userId } = request.user;

      const teams = await Models.teams().find({ 'members.userId': userId }).toArray();

      // Hydrate all teams' members with username/email
      return { teams: await Promise.all(teams.map((team) => hydrateTeamMembers(team))) };
    } catch (error) {
      log.error(`Get teams error: ${errorMessage(error)}`);
      return reply.code(500).send({ error: 'Failed to get teams' });
    }
  });

  /** GET /api/teams/:teamId — team details. */
  app.get(
    '/:teamId',
    { onRequest: verifyTeamMember, schema: { tags: ['teams'], summary: 'Get team details', params: TeamParams } },
    async (request, reply) => {
      try {
        return { team: await hydrateTeamMembers(request.team) };
      } catch (error) {
        log.error(`Get team error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get team' });
      }
    },
  );

  /** POST /api/teams/:teamId/members — add a member to the team. */
  app.post(
    '/:teamId/members',
    {
      onRequest: verifyTeamAdmin,
      schema: { tags: ['teams'], summary: 'Add a member to the team', params: TeamParams, body: AddMemberBody },
    },
    async (request, reply) => {
      try {
        const { teamId } = request.params;
        // The schema's `format: 'email'` is looser than express-validator's isEmail() (TLD, length caps).
        if (!validator.isEmail(request.body.userEmail)) {
          return reply.code(400).send(validationError('userEmail', 'Invalid email'));
        }
        const userEmail = normalizeEmail(request.body.userEmail);
        const { role = 'member' } = request.body;

        // Find user by email.
        // AUDIT-017: do not return a distinct 404 for unknown emails — that
        // turns this endpoint into a user-enumeration oracle. Treat unknown
        // email as a successful no-op (returning a consistent shape). When real
        // invitations are added, this is where you'd persist an `invites` row
        // keyed on the email so the user can claim it on signup.
        const user = await Models.users().findOne({ email: userEmail });

        if (!user) {
          log.info(`add-member: ignoring add for unregistered email (no enumeration leak)`);
          return {
            message: 'Invitation processed',
            member: null,
          };
        }

        // Check if already a member
        const team = await Models.teams().findOne({ teamId });
        if (!team) throw new Error('Team not found');
        const isMember = team.members.some((m) => m.userId === user.userId);

        if (isMember) {
          return reply.code(409).send({ error: 'User is already a team member' });
        }

        // Add member
        await Models.teams().updateOne(
          { teamId },
          {
            $push: {
              members: {
                userId: user.userId,
                role,
                joinedAt: new Date(),
              },
            },
          },
        );

        return {
          message: 'Member added successfully',
          member: {
            userId: user.userId,
            username: user.username,
            email: user.email,
            role,
          },
        };
      } catch (error) {
        log.error(`Add member error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to add member' });
      }
    },
  );

  /** DELETE /api/teams/:teamId/members/:userId — remove a member from the team. */
  app.delete(
    '/:teamId/members/:userId',
    {
      onRequest: verifyTeamAdmin,
      schema: { tags: ['teams'], summary: 'Remove a member from the team', params: MemberParams },
    },
    async (request, reply) => {
      try {
        const { teamId, userId } = request.params;

        // Cannot remove owner
        const team = await Models.teams().findOne({ teamId });
        if (!team) throw new Error('Team not found');
        const member = team.members.find((m) => m.userId === userId);

        if (member?.role === 'owner') {
          return reply.code(403).send({ error: 'Cannot remove team owner' });
        }

        await Models.teams().updateOne({ teamId }, { $pull: { members: { userId } } });
        evictFromTeamRooms(request.server.io, teamId, userId);

        return { message: 'Member removed successfully' };
      } catch (error) {
        log.error(`Remove member error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to remove member' });
      }
    },
  );

  /** PATCH /api/teams/:teamId — update team details. */
  app.patch(
    '/:teamId',
    {
      onRequest: verifyTeamAdmin,
      schema: { tags: ['teams'], summary: 'Update team details', params: TeamParams },
    },
    async (request, reply) => {
      try {
        const { teamId } = request.params;
        // No body schema: as with express.json(), a request without a JSON body is an empty update, not a 400.
        const rawName = ((request.body ?? {}) as { name?: unknown }).name;
        if (rawName !== undefined && typeof rawName !== 'string') return reply.code(400).send(NAME_ERROR);
        const name = rawName?.trim();
        if (name !== undefined && !validName(name)) return reply.code(400).send(NAME_ERROR);

        const updateFields: Partial<Pick<TeamDoc, 'name'>> = {};
        if (name) updateFields.name = name;

        await Models.teams().updateOne({ teamId }, { $set: updateFields });

        const updatedTeam = await Models.teams().findOne({ teamId });

        return {
          message: 'Team updated successfully',
          team: updatedTeam && (await hydrateTeamMembers(updatedTeam)),
        };
      } catch (error) {
        log.error(`Update team error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to update team' });
      }
    },
  );

  /** PATCH /api/teams/:teamId/members/:userId — change a member's role. */
  app.patch(
    '/:teamId/members/:userId',
    {
      onRequest: verifyTeamAdmin,
      schema: { tags: ['teams'], summary: "Change a member's role", params: MemberParams, body: UpdateRoleBody },
    },
    async (request, reply) => {
      try {
        const { teamId, userId } = request.params;
        const { role } = request.body;

        // String(): same comparison as isTeamMember (old data may hold non-string userIds).
        const member = request.team.members.find((m) => String(m.userId) === userId);
        if (!member) return reply.code(404).send({ error: 'Member not found' });
        if (member.role === 'owner') {
          return reply.code(400).send({ error: "Cannot change the team owner's role" });
        }

        // Match on the stored value; request.team is a snapshot, so the member may be gone by now.
        const { matchedCount } = await Models.teams().updateOne(
          { teamId, 'members.userId': member.userId },
          { $set: { 'members.$.role': role } },
        );
        if (matchedCount === 0) return reply.code(404).send({ error: 'Member not found' });

        const updatedTeam = await Models.teams().findOne({ teamId });

        return {
          message: 'Member role updated',
          team: updatedTeam && (await hydrateTeamMembers(updatedTeam)),
        };
      } catch (error) {
        log.error(`Update member role error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to update member role' });
      }
    },
  );

  /** POST /api/teams/:teamId/leave — remove yourself from the team. */
  app.post(
    '/:teamId/leave',
    { onRequest: verifyTeamMember, schema: { tags: ['teams'], summary: 'Leave a team', params: TeamParams } },
    async (request, reply) => {
      try {
        const { userId } = request.user;

        // String(): same comparison as isTeamMember (old data may hold non-string userIds).
        const member = request.team.members.find((m) => String(m.userId) === userId);
        if (!member) return reply.code(403).send({ error: 'Not a team member' });
        if (member.role === 'owner') {
          return reply.code(400).send({ error: 'Team owner cannot leave the team' });
        }

        // Pull by the stored value so a legacy non-string userId is matched too.
        await Models.teams().updateOne(
          { teamId: request.team.teamId },
          { $pull: { members: { userId: member.userId } } },
        );
        evictFromTeamRooms(request.server.io, request.team.teamId, userId);

        return { message: 'Left team' };
      } catch (error) {
        log.error(`Leave team error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to leave team' });
      }
    },
  );
};

export default teamRoutes;
