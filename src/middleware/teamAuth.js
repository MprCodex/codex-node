const { Models } = require('../models');

/**
 * Verify user is member of the team
 */
const verifyTeamMember = async (req, res, next) => {
  console.log('=== verifyTeamMember middleware triggered ===');
  console.log('Params:', req.params);
  console.log('User:', req.user);
  
  try {
    const { teamId } = req.params;
     // Log raw teamId details to detect invisible/extra characters
    const teamIdStr = String(teamId);
    const teamIdCodes = Array.from(teamIdStr).map(c => c.charCodeAt(0));
    console.log('teamId details:', { teamId: teamIdStr, length: teamIdStr.length, charCodes: teamIdCodes });

    console.log('Verifying team member:', { teamId, userId, userIdType: typeof userId });

    const team = await Models.teams().findOne({ teamId });

    if (!team) {
      console.log('Team not found for teamId:', teamId);
      return res.status(404).json({ error: 'Team not found' });
    }

    console.log('Team found:', { 
      teamId: team.teamId, 
      memberCount: team.members.length,
      memberUserIds: team.members.map(m => ({ userId: m.userId, type: typeof m.userId, role: m.role }))
    });

    const isMember = team.members.some(member => {
      console.log('Comparing:', { memberUserId: member.userId, reqUserId: userId, equal: member.userId === userId });
      return member.userId === userId;
    });

    if (!isMember) {
      console.log('User not found as team member');
      return res.status(403).json({ error: 'Not a team member' });
    }

    console.log('User verified as team member');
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