import { Models } from '../models';
import { isTeamMember } from '../plugins/auth';
import { verifyToken } from '../utils/jwt';
import type { AppSocket } from '../types/socket';
import type { ProjectDoc, TeamDoc } from '../types/models';

export type SocketAuthMiddleware = (socket: AppSocket, next: (err?: Error) => void) => Promise<void>;

export interface ProjectAuthorization {
  project: ProjectDoc;
  team: TeamDoc;
}

/**
 * Socket.io authentication middleware
 */
export function createAuthMiddleware(): SocketAuthMiddleware {
  return async (socket, next) => {
    try {
      const token: unknown = socket.handshake.auth.token;

      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      // A non-string token makes jwt.verify throw -> "Invalid token" below, as before.
      const decoded = verifyToken(token as string);
      const user = await Models.users().findOne({ userId: decoded.userId });

      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.data.userId = user.userId;
      socket.data.username = user.username;
      next();
    } catch {
      next(new Error('Authentication error: Invalid token'));
    }
  };
}

/**
 * Verify the caller is a member of the team that owns `projectId`.
 * Use this at the top of every socket handler that accepts a projectId
 * from the client payload — sockets do not run the HTTP middleware chain.
 *
 * Returns the project + team on success, or null when access is denied
 * (caller should respond with an error event and bail out).
 */
export async function authorizeProject(socket: AppSocket, projectId: unknown): Promise<ProjectAuthorization | null> {
  if (!projectId || typeof projectId !== 'string') return null;

  const project = await Models.projects().findOne({ projectId });
  if (!project) return null;

  const team = await Models.teams().findOne({ teamId: project.teamId });
  if (!team) return null;

  if (!isTeamMember(team, socket.data.userId)) return null;

  return { project, team };
}
