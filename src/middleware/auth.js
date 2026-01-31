const jwt = require('jsonwebtoken');
const { Models } = require('../models');

const authMiddleware = async (req, res, next) => {
  console.log('=== authMiddleware triggered ===');
  console.log('Path:', req.path);
  console.log('Original URL:', req.originalUrl);
  
  try {
    // Get token from header
    const authHeader = req.headers.authorization;
    console.log('Auth header:', authHeader ? 'Present' : 'Missing');
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      console.log('No token provided, returning 401');
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.substring(7);
    console.log('Token extracted, length:', token.length);

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    console.log('Token decoded:', decoded);

    // Check if user exists
    const user = await Models.users().findOne({ userId: decoded.userId });
    console.log('User found:', user ? 'Yes' : 'No');
    
    if (!user) {
      console.log('User not found in DB');
      return res.status(401).json({ error: 'User not found' });
    }

    // Attach user to request
    req.user = {
      userId: user.userId,
      email: user.email,
      username: user.username
    };

    console.log('Auth successful, calling next()');
    next();
  } catch (error) {
    console.log('Auth error:', error.name, error.message);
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