const jwt = require('jsonwebtoken');
const { Models } = require('../models');

/**
 * Socket.io authentication middleware
 */
function createAuthMiddleware() {
  return async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;

      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await Models.users().findOne({ userId: decoded.userId });

      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.userId = user.userId;
      socket.username = user.username;
      next();
    } catch (error) {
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
 *
 * @param {import('socket.io').Socket} socket
 * @param {string} projectId
 * @returns {Promise<{project:object, team:object} | null>}
 */
async function authorizeProject(socket, projectId) {
  if (!projectId || typeof projectId !== 'string') return null;

  const project = await Models.projects().findOne({ projectId });
  if (!project) return null;

  const team = await Models.teams().findOne({ teamId: project.teamId });
  if (!team) return null;

  const userIdStr = String(socket.userId);
  const isMember = team.members.some((m) => String(m.userId) === userIdStr);
  if (!isMember) return null;

  return { project, team };
}

module.exports = { createAuthMiddleware, authorizeProject };
