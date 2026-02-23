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

module.exports = { createAuthMiddleware };
