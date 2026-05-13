const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { body, validationResult } = require('express-validator');
const { Models } = require('../models');
const { generateToken, authMiddleware } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { authLogger: log } = require('../utils/logger');

const router = express.Router();

// AUDIT-018 — brute-force / enumeration limits.
// Keyed on IP for now; once login is wrapped in a CSRF-protected session
// token, swap to a username+IP composite key.
const loginLimiter    = rateLimit({ windowMs: 60_000, max: 10, label: 'login' });
const registerLimiter = rateLimit({ windowMs: 60_000, max:  5, label: 'register' });

/**
 * POST /api/auth/register
 * Register a new user
 */
router.post('/register', registerLimiter, [
  body('email').isEmail().normalizeEmail(),
  body('username').trim().isLength({ min: 3, max: 30 }),
  body('password').isLength({ min: 6 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, username, password } = req.body;

    // Check if user already exists
    const existingUser = await Models.users().findOne({
      $or: [{ email }, { username }]
    });

    if (existingUser) {
      return res.status(409).json({
        error: 'User already exists',
        field: existingUser.email === email ? 'email' : 'username'
      });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Create user
    const userId = uuidv4();
    const newUser = {
      userId,
      email,
      username,
      passwordHash,
      createdAt: new Date(),
      lastLogin: new Date()
    };

    await Models.users().insertOne(newUser);

    // Generate token
    const token = generateToken(userId);

    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: {
        userId,
        email,
        username
      }
    });
  } catch (error) {
    log.error(`Registration error: ${error.message}`);
    res.status(500).json({ error: 'Registration failed' });
  }
});

/**
 * POST /api/auth/login
 * Login user
 */
router.post('/login', loginLimiter, [
  body('email').isEmail().normalizeEmail(),
  body('password').notEmpty()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password } = req.body;

    // Find user
    const user = await Models.users().findOne({ email });

    // Always run bcrypt against either the real hash or a fixed dummy hash
    // (audit AUDIT-016) so that response timing doesn't leak which emails are
    // registered. The dummy is a real bcrypt output of "*" with cost 10 so it
    // can never match a real password.
    const DUMMY_HASH = '$2a$10$Cw7aVm4Bh1KhQp3GRqM6PuXKTAeMSFqo0bNb5O1k9B0qQdK0kqU3K';
    const passwordHash = user ? user.passwordHash : DUMMY_HASH;
    const bcryptOk = await bcrypt.compare(password, passwordHash);

    if (!user || !bcryptOk) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Update last login
    await Models.users().updateOne(
      { userId: user.userId },
      { $set: { lastLogin: new Date() } }
    );

    // Generate token
    const token = generateToken(user.userId);

    res.json({
      message: 'Login successful',
      token,
      user: {
        userId: user.userId,
        email: user.email,
        username: user.username
      }
    });
  } catch (error) {
    log.error(`Login error: ${error.message}`);
    res.status(500).json({ error: 'Login failed' });
  }
});

/**
 * GET /api/auth/me
 * Get current user info
 */
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const user = await Models.users().findOne(
      { userId: req.user.userId },
      { projection: { passwordHash: 0 } }
    );

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  } catch (error) {
    log.error(`Get user error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get user info' });
  }
});

module.exports = router;