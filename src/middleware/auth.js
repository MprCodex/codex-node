const jwt = require('jsonwebtoken');
const { Models } = require('../models');
const { authLogger: log } = require('../utils/logger');

const authMiddleware = async (req, res, next) => {
  log.trace(`Auth check: ${req.method} ${req.path}`);
  
  try {
    // Get token from header
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      log.debug('No token provided');
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.substring(7);

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Check if user exists
    const user = await Models.users().findOne({ userId: decoded.userId });
    
    if (!user) {
      log.debug('User not found in DB');
      return res.status(401).json({ error: 'User not found' });
    }

    // Attach user to request
    req.user = {
      userId: user.userId,
      email: user.email,
      username: user.username,
      // Default everyone to plain 'user'. Promote admins by setting `role:'admin'`
      // directly in the DB (no API to do this — by design). Used by
      // routes/container.routes.js admin gate.
      role: user.role || 'user'
    };

    next();
  } catch (error) {
    log.debug(`Auth failed: ${error.name}`);
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Invalid token' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired' });
    }
    return res.status(500).json({ error: 'Authentication failed' });
  }
};

const generateToken = (userId) => {
  return jwt.sign(
    { userId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
};

module.exports = { authMiddleware, generateToken };