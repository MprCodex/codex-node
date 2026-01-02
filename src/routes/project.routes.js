const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { body, validationResult } = require('express-validator');
const { Models } = require('../models');
const { authMiddleware } = require('../middleware/auth');
const { verifyProjectAccess } = require('../middleware/teamAuth');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * POST /api/projects
 * Create a new project under a team
 */
router.post('/', [
  body('name').trim().isLength({ min: 1 }),
  body('teamId').notEmpty(),
  body('type').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { name, teamId, type } = req.body;
    const { userId } = req.user;

    // Verify team exists and user is a member
    const team = await Models.teams().findOne({ teamId });
    if (!team) return res.status(404).json({ error: 'Team not found' });

    const isMember = team.members.some(m => m.userId === userId);
    if (!isMember) return res.status(403).json({ error: 'Not a team member' });

    const projectId = uuidv4();
    const project = {
      projectId,
      name,
      type: type || 'express',
      containerId: null,
      status: 'stopped',
      teamId,
      createdBy: userId,
      createdAt: new Date(),
      lastAccessed: new Date(),
      port: null,
      metadata: {}
    };

    await Models.projects().insertOne(project);

    // add to team.projects
    await Models.teams().updateOne({ teamId }, { $push: { projects: projectId } });

    res.status(201).json({ message: 'Project created', project });
  } catch (error) {
    console.error('Create project error:', error);
    res.status(500).json({ error: 'Failed to create project' });
  }
});

/**
 * GET /api/projects
 * List projects accessible to current user
 */
router.get('/', async (req, res) => {
  try {
    const { userId } = req.user;

    const teams = await Models.teams().find({ 'members.userId': userId }).toArray();
    const teamIds = teams.map(t => t.teamId);

    const projects = await Models.projects().find({ teamId: { $in: teamIds } }).toArray();

    res.json({ projects });
  } catch (error) {
    console.error('List projects error:', error);
    res.status(500).json({ error: 'Failed to list projects' });
  }
});

/**
 * GET /api/projects/:projectId
 * Get project details (requires project access)
 */
router.get('/:projectId', verifyProjectAccess, async (req, res) => {
  try {
    res.json({ project: req.project });
  } catch (error) {
    console.error('Get project error:', error);
    res.status(500).json({ error: 'Failed to get project' });
  }
});

/**
 * PATCH /api/projects/:projectId
 * Update project (requires project access)
 */
router.patch('/:projectId', verifyProjectAccess, [
  body('name').optional().trim().isLength({ min: 1 }),
  body('status').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { projectId } = req.params;
    const updateFields = {};
    const { name, status } = req.body;
    if (name) updateFields.name = name;
    if (status) updateFields.status = status;

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ error: 'No updatable fields provided' });
    }

    await Models.projects().updateOne({ projectId }, { $set: updateFields });
    const updated = await Models.projects().findOne({ projectId });

    res.json({ message: 'Project updated', project: updated });
  } catch (error) {
    console.error('Update project error:', error);
    res.status(500).json({ error: 'Failed to update project' });
  }
});

/**
 * DELETE /api/projects/:projectId
 * Delete a project (requires team admin/owner)
 */
router.delete('/:projectId', verifyProjectAccess, async (req, res) => {
  try {
    const { project, team } = req;
    const { userId } = req.user;

    const member = team.members.find(m => m.userId === userId);
    if (!member || !['owner', 'admin'].includes(member.role)) {
      return res.status(403).json({ error: 'Admin access required to delete project' });
    }

    await Models.projects().deleteOne({ projectId: project.projectId });
    await Models.teams().updateOne({ teamId: team.teamId }, { $pull: { projects: project.projectId } });

    res.json({ message: 'Project deleted' });
  } catch (error) {
    console.error('Delete project error:', error);
    res.status(500).json({ error: 'Failed to delete project' });
  }
});

module.exports = router;
