const { Models } = require('../models');
const { authLogger: log } = require('../utils/logger');

/**
 * Verify user is member of the team
 */
const verifyTeamMember = async (req, res, next) => {
  try {
    const { teamId } = req.params;
    const { userId } = req.user;

    const team = await Models.teams().findOne({ teamId });

    if (!team) {
      return res.status(404).json({ error: 'Team not found' });
    }

    // Use String() for type-safe comparison (MongoDB ObjectIds vs strings)
    const userIdStr = String(userId);
    const isMember = team.members.some(member => String(member.userId) === userIdStr);

    if (!isMember) {
      return res.status(403).json({ error: 'Not a team member' });
    }

    req.team = team;
    next();
  } catch (error) {
    log.error(`Team verification error: ${error.message}`);
    res.status(500).json({ error: 'Failed to verify team membership' });
  }
};

/**
 * Verify user is admin or owner of the team
 */
const verifyTeamAdmin = async (req, res, next) => {
  try {
    const { teamId } = req.params;
    const { userId } = req.user;

    const team = await Models.teams().findOne({ teamId });

    if (!team) {
      return res.status(404).json({ error: 'Team not found' });
    }

    // Use String() for type-safe comparison
    const userIdStr = String(userId);
    const member = team.members.find(m => String(m.userId) === userIdStr);

    if (!member || !['owner', 'admin'].includes(member.role)) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    req.team = team;
    next();
  } catch (error) {
    log.error(`Team admin verification error: ${error.message}`);
    res.status(500).json({ error: 'Failed to verify team admin' });
  }
};

/**
 * Verify user has access to project through team
 */
const verifyProjectAccess = async (req, res, next) => {
  try {
    const { projectId } = req.params;
    const { userId } = req.user;

    const project = await Models.projects().findOne({ projectId });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const team = await Models.teams().findOne({ teamId: project.teamId });

    if (!team) {
      return res.status(404).json({ error: 'Associated team not found' });
    }

    // Use String() for type-safe comparison
    const userIdStr = String(userId);
    const isMember = team.members.some(member => String(member.userId) === userIdStr);

    if (!isMember) {
      return res.status(403).json({ error: 'No access to this project' });
    }

    req.project = project;
    req.team = team;
    next();
  } catch (error) {
    log.error(`Project access verification error: ${error.message}`);
    res.status(500).json({ error: 'Failed to verify project access' });
  }
};

module.exports = {
  verifyTeamMember,
  verifyTeamAdmin,
  verifyProjectAccess
};