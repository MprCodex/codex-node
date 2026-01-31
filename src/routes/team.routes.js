const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { body, validationResult } = require('express-validator');
const { Models } = require('../models');
const { authMiddleware } = require('../middleware/auth');
const { verifyTeamMember, verifyTeamAdmin } = require('../middleware/teamAuth');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * POST /api/teams
 * Create a new team
 */
router.post('/', [
  body('name').trim().isLength({ min: 3, max: 50 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { name } = req.body;
    const { userId } = req.user;

    const teamId = uuidv4();
    const team = {
      teamId,
      name,
      members: [
        {
          userId,
          role: 'owner',
          joinedAt: new Date()
        }
      ],
      projects: [],
      createdAt: new Date(),
      lastActive: new Date()
    };

    await Models.teams().insertOne(team);

    res.status(201).json({
      message: 'Team created successfully',
      team
    });
  } catch (error) {
    console.error('Create team error:', error);
    res.status(500).json({ error: 'Failed to create team' });
  }
});

/**
 * GET /api/teams
 * Get all teams for current user
 */
router.get('/', async (req, res) => {
  try {
    const { userId } = req.user;

    const teams = await Models.teams().find({
      'members.userId': userId
    }).toArray();

    res.json({ teams });
  } catch (error) {
    console.error('Get teams error:', error);
    res.status(500).json({ error: 'Failed to get teams' });
  }
});

/**
 * GET /api/teams/:teamId
 * Get team details
 */
router.get('/:teamId', (req, res, next) => {
  console.log('=== GET /api/teams/:teamId route hit ===');
  console.log('Params:', req.params);
  console.log('User from auth:', req.user);
  next();
}, verifyTeamMember, async (req, res) => {
  console.log('=== Inside route handler ===');
  try {
    res.json({ team: req.team });
  } catch (error) {
    console.error('Get team error:', error);
    res.status(500).json({ error: 'Failed to get team' });
  }
});

/**
 * POST /api/teams/:teamId/members
 * Add member to team
 */
router.post('/:teamId/members', verifyTeamAdmin, [
  body('userEmail').isEmail().normalizeEmail(),
  body('role').optional().isIn(['member', 'admin'])
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { teamId } = req.params;
    const { userEmail, role = 'member' } = req.body;

    // Find user by email
    const user = await Models.users().findOne({ email: userEmail });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Check if already a member
    const team = await Models.teams().findOne({ teamId });
    const isMember = team.members.some(m => m.userId === user.userId);

    if (isMember) {
      return res.status(409).json({ error: 'User is already a team member' });
    }

    // Add member
    await Models.teams().updateOne(
      { teamId },
      {
        $push: {
          members: {
            userId: user.userId,
            role,
            joinedAt: new Date()
          }
        }
      }
    );

    res.json({
      message: 'Member added successfully',
      member: {
        userId: user.userId,
        username: user.username,
        email: user.email,
        role
      }
    });
  } catch (error) {
    console.error('Add member error:', error);
    res.status(500).json({ error: 'Failed to add member' });
  }
});

/**
 * DELETE /api/teams/:teamId/members/:userId
 * Remove member from team
 */
router.delete('/:teamId/members/:userId', verifyTeamAdmin, async (req, res) => {
  try {
    const { teamId, userId } = req.params;

    // Cannot remove owner
    const team = await Models.teams().findOne({ teamId });
    const member = team.members.find(m => m.userId === userId);

    if (member?.role === 'owner') {
      return res.status(403).json({ error: 'Cannot remove team owner' });
    }

    await Models.teams().updateOne(
      { teamId },
      { $pull: { members: { userId } } }
    );

    res.json({ message: 'Member removed successfully' });
  } catch (error) {
    console.error('Remove member error:', error);
    res.status(500).json({ error: 'Failed to remove member' });
  }
});

/**
 * PATCH /api/teams/:teamId
 * Update team details
 */
router.patch('/:teamId', verifyTeamAdmin, [
  body('name').optional().trim().isLength({ min: 3, max: 50 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { teamId } = req.params;
    const { name } = req.body;

    const updateFields = {};
    if (name) updateFields.name = name;

    await Models.teams().updateOne(
      { teamId },
      { $set: updateFields }
    );

    const updatedTeam = await Models.teams().findOne({ teamId });

    res.json({
      message: 'Team updated successfully',
      team: updatedTeam
    });
  } catch (error) {
    console.error('Update team error:', error);
    res.status(500).json({ error: 'Failed to update team' });
  }
});

module.exports = router;