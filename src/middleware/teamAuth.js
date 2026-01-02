const { Models } = require('../models');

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

    const isMember = team.members.some(member => member.userId === userId);

    if (!isMember) {
      return res.status(403).json({ error: 'Not a team member' });
    }

    req.team = team;
    next();
  } catch (error) {
    console.error('Team verification error:', error);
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

    const member = team.members.find(m => m.userId === userId);

    if (!member || !['owner', 'admin'].includes(member.role)) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    req.team = team;
    next();
  } catch (error) {
    console.error('Team admin verification error:', error);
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

    const isMember = team.members.some(member => member.userId === userId);

    if (!isMember) {
      return res.status(403).json({ error: 'No access to this project' });
    }

    req.project = project;
    req.team = team;
    next();
  } catch (error) {
    console.error('Project access verification error:', error);
    res.status(500).json({ error: 'Failed to verify project access' });
  }
};

module.exports = {
  verifyTeamMember,
  verifyTeamAdmin,
  verifyProjectAccess
};