import type { AppServer } from './socket';
import type { AuthUser, ProjectDoc, TeamDoc } from './models';

declare module 'fastify' {
  interface FastifyInstance {
    /** Socket.io server sharing this instance's HTTP server. */
    io: AppServer;
  }

  interface FastifyRequest {
    /** Set by the `authenticate` preHandler. */
    user: AuthUser;
    /** Set by `verifyTeamMember` / `verifyTeamAdmin` / `verifyProjectAccess`. */
    team: TeamDoc;
    /** Set by `verifyProjectAccess`. */
    project: ProjectDoc;
  }
}
