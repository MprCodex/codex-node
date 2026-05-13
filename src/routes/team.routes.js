const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { body, validationResult } = require('express-validator');
const { Models } = require('../models');
const { authMiddleware } = require('../middleware/auth');
const { verifyTeamMember, verifyTeamAdmin } = require('../middleware/teamAuth');
const { createLogger } = require('../utils/logger');

const log = createLogger('TeamAPI');
const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * Hydrate team members with username and email from the users collection.
 * The DB only stores userId, role, joinedAt — this adds the display fields.
 */
async function hydrateTeamMembers(team) {
  if (!team || !team.members || team.members.length === 0) return team;

  const userIds = team.members.map((m) => m.userId);
  const users = await Models.users()
    .find({ userId: { $in: userIds } })
    .project({ userId: 1, username: 1, email: 1 })
    .toArray();

  const userMap = new Map(users.map((u) => [u.userId, u]));

  team.members = team.members.map((m) => {
    const user = userMap.get(m.userId);
    return {
      ...m,
      username: user?.username ?? null,
      email: user?.email ?? null,
    };
  });

  return team;
}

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

    // Hydrate owner's username/email before responding
    await hydrateTeamMembers(team);

    res.status(201).json({
      message: 'Team created successfully',
      team
    });
  } catch (error) {
    log.error(`Create team error: ${error.message}`);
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

    // Hydrate all teams' members with username/email
    await Promise.all(teams.map(hydrateTeamMembers));

    res.json({ teams });
  } catch (error) {
    log.error(`Get teams error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get teams' });
  }
});

/**
 * GET /api/teams/:teamId
 * Get team details
 */
router.get('/:teamId', verifyTeamMember, async (req, res) => {
  try {
    await hydrateTeamMembers(req.team);
    res.json({ team: req.team });
  } catch (error) {
    log.error(`Get team error: ${error.message}`);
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

    // Find user by email.
    // AUDIT-017: do not return a distinct 404 for unknown emails — that
    // turns this endpoint into a user-enumeration oracle. Treat unknown
    // email as a successful no-op (returning a consistent shape). When real
    // invitations are added, this is where you'd persist an `invites` row
    // keyed on the email so the user can claim it on signup.
    const user = await Models.users().findOne({ email: userEmail });

    if (!user) {
      log.info(`add-member: ignoring add for unregistered email (no enumeration leak)`);
      return res.json({
        message: 'Invitation processed',
        member: null
      });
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
    log.error(`Add member error: ${error.message}`);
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
    log.error(`Remove member error: ${error.message}`);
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
    await hydrateTeamMembers(updatedTeam);

    res.json({
      message: 'Team updated successfully',
      team: updatedTeam
    });
  } catch (error) {
    log.error(`Update team error: ${error.message}`);
    res.status(500).json({ error: 'Failed to update team' });
  }
});

module.exports = router;