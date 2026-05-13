const express = require('express');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs').promises;
const { body, validationResult } = require('express-validator');
const { Models } = require('../models');
const { authMiddleware } = require('../middleware/auth');
const { verifyProjectAccess } = require('../middleware/teamAuth');
const containerService = require('../services/containerService');
const containerConfig = require('../config/containerConfig');
const DockerUtils = require('../utils/docker');
const { projectLogger: log } = require('../utils/logger');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * POST /api/projects
 * Create a new project under a team with container assignment
 */
router.post('/', [
  body('name').trim().isLength({ min: 1 }),
  body('teamId').notEmpty(),
  body('type').optional().isString().custom((value) => {
    if (value && !containerConfig.isSupported(value)) {
      throw new Error(`Unsupported project type: ${value}. Supported types: ${containerConfig.supportedTypes.join(', ')}`);
    }
    return true;
  })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { name, teamId, type } = req.body;
    const { userId } = req.user;

    // Verify team exists and user is a member
    const team = await Models.teams().findOne({ teamId });
    if (!team) return res.status(404).json({ error: 'Team not found' });

    // Use String() for type-safe comparison
    const userIdStr = String(userId);
    const isMember = team.members.some(m => String(m.userId) === userIdStr);
    if (!isMember) return res.status(403).json({ error: 'Not a team member' });

    const projectId = uuidv4();
    const projectType = type || 'nodejs';
    const containerType = containerConfig.getContainerType(projectType);

    // Create project in DB (without container initially)
    const project = {
      projectId,
      name,
      type: projectType,
      teamId,
      createdBy: userId,
      createdAt: new Date(),
      lastAccessed: new Date(),
      container: {
        containerId: null,
        containerName: null,
        imageName: null,
        status: 'creating',
        assignedAt: null,
        lastUsed: null,
        hostPort: null,
        internalPort: null,
        error: null
      },
      metadata: {
        entryCommand: null,
        installedPackages: [],
        envVars: {},
        dependencies: {}
      }
    };

    await Models.projects().insertOne(project);

    // Add to team.projects
    await Models.teams().updateOne({ teamId }, { $push: { projects: projectId } });

    // Assign container from pool (async - don't block response)
    let containerDetails = null;
    try {
      containerDetails = await containerService.assignContainer(projectId, projectType, teamId);
      project.container = {
        containerId: containerDetails.containerId,
        containerName: containerDetails.containerName,
        imageName: containerConfig.getImage(containerType),
        status: 'running',
        assignedAt: new Date(),
        lastUsed: new Date(),
        hostPort: containerDetails.hostPort,
        internalPort: containerDetails.internalPort,
        error: null
      };
    } catch (containerError) {
      log.error(`Container assignment failed: ${containerError.message}`);
      project.container.status = 'error';
      project.container.error = containerError.message;
      
      // Update project with error status
      await Models.projects().updateOne(
        { projectId },
        { $set: { 'container.status': 'error', 'container.error': containerError.message } }
      );
    }

    res.status(201).json({ 
      message: 'Project created', 
      project,
      container: containerDetails
    });
  } catch (error) {
    log.error(`Create project error: ${error.message}`);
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

    const projectIds = projects.map((project) => project.projectId);
    const sessionsByProject = projectIds.length > 0
      ? await Models.sessions().aggregate([
        { $match: { projectId: { $in: projectIds } } },
        {
          $group: {
            _id: '$projectId',
            activeSessionCount: { $sum: 1 },
            activeUserIds: { $addToSet: '$userId' }
          }
        }
      ]).toArray()
      : [];

    const sessionsMap = new Map(
      sessionsByProject.map((entry) => [entry._id, entry])
    );

    const projectsWithActivity = await Promise.all(projects.map(async (project) => {
      const sessionStats = sessionsMap.get(project.projectId);
      const activeUserIds = Array.isArray(sessionStats?.activeUserIds)
        ? sessionStats.activeUserIds
        : [];

      const activeTeammateCount = activeUserIds.filter(
        (id) => String(id) !== String(userId)
      ).length;

      // Resolve runtime status from Docker to avoid stale DB/UI state.
      let runtimeStatus = project.container?.status || 'not-assigned';
      const containerId = project.container?.containerId;

      if (containerId) {
        const dockerStatus = await DockerUtils.getContainerStatus(containerId);

        if (dockerStatus === 'running' || dockerStatus === 'paused') {
          runtimeStatus = dockerStatus;
        } else if (dockerStatus === 'exited' || dockerStatus === 'dead' || dockerStatus === 'created') {
          runtimeStatus = 'stopped';
        } else if (!dockerStatus) {
          runtimeStatus = 'stopped';
        }
      }

      const canForceStop = runtimeStatus === 'running' && activeTeammateCount === 0;

      return {
        ...project,
        container: {
          ...project.container,
          status: runtimeStatus
        },
        activeSessionCount: sessionStats?.activeSessionCount || 0,
        activeTeammateCount,
        canForceStop
      };
    }));

    res.json({ projects: projectsWithActivity });
  } catch (error) {
    log.error(`List projects error: ${error.message}`);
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
    log.error(`Get project error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get project' });
  }
});

/**
 * PATCH /api/projects/:projectId
 * Update project (requires project access)
 */
router.patch('/:projectId', verifyProjectAccess, [
  body('name').optional().trim().isLength({ min: 1, max: 100 }),
  // AUDIT-024: status was an unconstrained string. Restrict to the actual
  // states the system uses; arbitrary values broke downstream UI checks.
  body('status').optional().isIn(['running', 'paused', 'stopped', 'creating', 'error']),
  // Cap notes length to a sane bound (50 KB). Markdown is rendered via MDX
  // on the frontend; oversized payloads are pure DoS surface.
  body('notes').optional().isString().isLength({ max: 50_000 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { projectId } = req.params;
    const updateFields = {};
    const { name, status, notes } = req.body;
    if (name) updateFields.name = name;
    if (status) updateFields.status = status;
    if (notes !== undefined) updateFields.notes = notes;

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ error: 'No updatable fields provided' });
    }

    await Models.projects().updateOne({ projectId }, { $set: updateFields });
    const updated = await Models.projects().findOne({ projectId });

    res.json({ message: 'Project updated', project: updated });
  } catch (error) {
    log.error(`Update project error: ${error.message}`);
    res.status(500).json({ error: 'Failed to update project' });
  }
});

/**
 * DELETE /api/projects/:projectId
 * Delete a project (requires team admin/owner)
 * Removes: container, project files on disk, MongoDB documents
 */
router.delete('/:projectId', verifyProjectAccess, async (req, res) => {
  try {
    const { project, team } = req;
    const { userId } = req.user;

    const member = team.members.find(m => String(m.userId) === String(userId));
    if (!member || !['owner', 'admin'].includes(member.role)) {
      return res.status(403).json({ error: 'Admin access required to delete project' });
    }

    // 1. Remove container completely (not just release to pool)
    try {
      await containerService.releaseContainer(project.projectId, false);
    } catch (containerError) {
      log.error(`Error removing container: ${containerError.message}`);
      // Continue with deletion even if container removal fails
    }

    // 2. Delete project files from disk
    try {
      const projectPath = containerService.getProjectPath(project.projectId, project.teamId);
      await fs.rm(projectPath, { recursive: true, force: true });
      log.info(`Deleted project files at ${projectPath}`);
    } catch (fsError) {
      log.error(`Error deleting project files: ${fsError.message}`);
      // Continue even if file deletion fails
    }

    // 3. Delete project-related data from MongoDB
    try {
      // Delete file records
      await Models.getDB().collection('files').deleteMany({ projectId: project.projectId });
      // Delete project files indexed by fileService
      await Models.projectFiles().deleteMany({ projectId: project.projectId });
      // Delete command history
      await Models.getDB().collection('commandHistory').deleteMany({ projectId: project.projectId });
      // Delete container events
      await Models.getDB().collection('containerEvents').deleteMany({ projectId: project.projectId });
      // Delete resource stats
      await Models.getDB().collection('resourceStats').deleteMany({ projectId: project.projectId });
      // AUDIT-025: also wipe fileLocks and sessions referencing the project,
      // otherwise these orphan rows linger until their TTL (1h / 24h) and
      // confuse the idle-check job.
      await Models.fileLocks().deleteMany({ projectId: project.projectId });
      await Models.sessions().deleteMany({ projectId: project.projectId });
    } catch (cleanupError) {
      log.error(`Error cleaning up project data: ${cleanupError.message}`);
    }

    // 4. Delete the project document and remove from team
    await Models.projects().deleteOne({ projectId: project.projectId });
    await Models.teams().updateOne({ teamId: team.teamId }, { $pull: { projects: project.projectId } });

    log.info(`Project ${project.projectId} fully deleted by user ${userId}`);
    res.json({ message: 'Project deleted' });
  } catch (error) {
    log.error(`Delete project error: ${error.message}`);
    res.status(500).json({ error: 'Failed to delete project' });
  }
});

// ============================================
// CONTAINER MANAGEMENT ENDPOINTS
// ============================================

/**
 * GET /api/projects/:projectId/container
 * Get container info for a project
 */
router.get('/:projectId/container', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;

    // Get container details
    const container = await containerService.getProjectContainer(project.projectId);

    if (!container) {
      return res.status(404).json({ 
        error: 'No container assigned to this project',
        containerStatus: project.container?.status || 'not-assigned'
      });
    }

    res.json({ container });
  } catch (error) {
    log.error(`Get container error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get container info' });
  }
});

/**
 * POST /api/projects/:projectId/container/start
 * Start project container
 */
router.post('/:projectId/container/start', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;

    // Check if container exists
    const existingContainer = await containerService.getProjectContainer(project.projectId);
    
    if (!existingContainer) {
      // Assign a new container
      const containerDetails = await containerService.assignContainer(
        project.projectId,
        project.type,
        project.teamId
      );
      
      return res.json({ 
        message: 'Container assigned and started',
        container: containerDetails
      });
    }

    // Start existing container
    const container = await containerService.startContainer(project.projectId);

    res.json({ 
      message: 'Container started',
      container
    });
  } catch (error) {
    log.error(`Start container error: ${error.message}`);
    res.status(500).json({ error: 'Failed to start container' });
  }
});

/**
 * POST /api/projects/:projectId/container/stop
 * Stop/pause project container
 */
router.post('/:projectId/container/stop', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;
    const { userId } = req.user;
    const { pause = true } = req.body;

    // Hard-stop is denied if any teammate (excluding requester) is currently active.
    if (pause === false) {
      const activeTeammateCount = await Models.sessions().countDocuments({
        projectId: project.projectId,
        userId: { $ne: userId }
      });

      if (activeTeammateCount > 0) {
        return res.status(409).json({
          error: 'Cannot stop container while teammates are active in this project'
        });
      }
    }

    await containerService.stopContainer(project.projectId, pause);

    res.json({ 
      message: pause ? 'Container paused' : 'Container stopped',
      status: pause ? 'paused' : 'stopped'
    });
  } catch (error) {
    log.error(`Stop container error: ${error.message}`);
    res.status(500).json({ error: 'Failed to stop container' });
  }
});

/**
 * POST /api/projects/:projectId/container/exec
 * Execute command in project container
 */
router.post('/:projectId/container/exec', verifyProjectAccess, [
  body('command').notEmpty().withMessage('Command is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { project } = req;
    const { command } = req.body;

    const result = await containerService.execInContainer(project.projectId, command);

    res.json({ 
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr
    });
  } catch (error) {
    log.error(`Exec command error: ${error.message}`);
    res.status(500).json({ error: 'Failed to execute command' });
  }
});

/**
 * POST /api/projects/:projectId/container/sync
 * Sync files between container and host
 */
router.post('/:projectId/container/sync', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;
    const { direction = 'from-container' } = req.body;

    if (direction === 'from-container') {
      await containerService.syncProjectFiles(project.projectId);
    } else if (direction === 'to-container') {
      await containerService.pushProjectFiles(project.projectId);
    } else {
      return res.status(400).json({ error: 'Invalid direction. Use "from-container" or "to-container"' });
    }

    res.json({ message: `Files synced ${direction}` });
  } catch (error) {
    log.error(`Sync files error: ${error.message}`);
    res.status(500).json({ error: 'Failed to sync files' });
  }
});

/**
 * POST /api/projects/:projectId/container/reassign
 * Reassign a new container to the project (force new container)
 */
router.post('/:projectId/container/reassign', verifyProjectAccess, async (req, res) => {
  try {
    const { project, team } = req;
    const { userId } = req.user;

    // Only admin/owner can reassign containers
    const member = team.members.find(m => m.userId === userId);
    if (!member || !['owner', 'admin'].includes(member.role)) {
      return res.status(403).json({ error: 'Admin access required to reassign container' });
    }

    // Release existing container
    try {
      await containerService.releaseContainer(project.projectId, true);
    } catch (releaseError) {
      log.warn(`Error releasing old container: ${releaseError.message}`);
    }

    // Assign new container
    const containerDetails = await containerService.assignContainer(
      project.projectId,
      project.type,
      project.teamId
    );

    res.json({ 
      message: 'Container reassigned',
      container: containerDetails
    });
  } catch (error) {
    log.error(`Reassign container error: ${error.message}`);
    res.status(500).json({ error: 'Failed to reassign container' });
  }
});

module.exports = router;
