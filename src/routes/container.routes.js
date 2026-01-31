/**
 * Container Management Routes (Admin)
 * Endpoints for managing the container pool and system-wide container operations
 */

const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const containerPool = require('../utils/containerPool');
const containerService = require('../services/containerService');
const containerConfig = require('../config/containerConfig');
const DockerUtils = require('../utils/docker');
const { Models } = require('../models');
const { createLogger } = require('../utils/logger');

const log = createLogger('ContainerAPI');
const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * Admin check middleware
 * In production, replace with proper admin role verification
 */
const adminMiddleware = async (req, res, next) => {
  // TODO: Implement proper admin role check from user model
  // For now, allow all authenticated users (development only)
  const isAdmin = process.env.NODE_ENV === 'development' || req.user?.isAdmin;
  
  if (!isAdmin && process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  
  next();
};

// Apply admin middleware to all routes
router.use(adminMiddleware);

// ============================================
// POOL MANAGEMENT ENDPOINTS
// ============================================

/**
 * GET /api/containers/pool
 * View pool status and statistics
 */
router.get('/pool', async (req, res) => {
  try {
    const stats = await containerPool.getPoolStats();
    const poolContainers = await containerPool.getPoolStatus();
    
    res.json({
      stats,
      containers: poolContainers,
      config: {
        poolSizes: containerConfig.poolSize,
        supportedTypes: containerConfig.supportedTypes
      }
    });
  } catch (error) {
    log.error(`Get pool status error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get pool status' });
  }
});

/**
 * POST /api/containers/pool/refill
 * Manually refill the container pool
 */
router.post('/pool/refill', async (req, res) => {
  try {
    const { type } = req.body;
    
    if (type) {
      // Refill specific type
      if (!containerConfig.supportedTypes.includes(type)) {
        return res.status(400).json({ error: `Invalid type: ${type}` });
      }
      await containerPool.refillPool(type);
    } else {
      // Refill all types
      for (const t of containerConfig.supportedTypes) {
        await containerPool.refillPool(t);
      }
    }
    
    const stats = await containerPool.getPoolStats();
    res.json({ message: 'Pool refilled', stats });
  } catch (error) {
    log.error(`Refill pool error: ${error.message}`);
    res.status(500).json({ error: 'Failed to refill pool' });
  }
});

/**
 * POST /api/containers/pool/initialize
 * Initialize or reinitialize the container pool
 */
router.post('/pool/initialize', async (req, res) => {
  try {
    await containerPool.initialize();
    const stats = await containerPool.getPoolStats();
    
    res.json({ message: 'Pool initialized', stats });
  } catch (error) {
    log.error(`Initialize pool error: ${error.message}`);
    res.status(500).json({ error: 'Failed to initialize pool' });
  }
});

/**
 * DELETE /api/containers/pool/cleanup
 * Cleanup all pool containers (use with caution)
 */
router.delete('/pool/cleanup', async (req, res) => {
  try {
    const { confirm } = req.body;
    
    if (confirm !== 'CLEANUP_POOL') {
      return res.status(400).json({ 
        error: 'Confirmation required',
        message: 'Send { "confirm": "CLEANUP_POOL" } to confirm cleanup'
      });
    }
    
    await containerPool.cleanup();
    
    res.json({ message: 'Pool cleaned up' });
  } catch (error) {
    log.error(`Cleanup pool error: ${error.message}`);
    res.status(500).json({ error: 'Failed to cleanup pool' });
  }
});

// ============================================
// INDIVIDUAL CONTAINER ENDPOINTS
// ============================================

/**
 * GET /api/containers/:containerId/stats
 * Get container metrics and stats
 */
router.get('/:containerId/stats', async (req, res) => {
  try {
    const { containerId } = req.params;
    
    const metrics = await DockerUtils.getContainerMetrics(containerId);
    const health = await DockerUtils.checkContainerHealth(containerId);
    const ports = await DockerUtils.getContainerPorts(containerId);
    
    res.json({
      containerId,
      metrics,
      health,
      ports
    });
  } catch (error) {
    log.error(`Get container stats error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get container stats' });
  }
});

/**
 * POST /api/containers/:containerId/recycle
 * Force recycle a container
 */
router.post('/:containerId/recycle', async (req, res) => {
  try {
    const { containerId } = req.params;
    
    await DockerUtils.recycleContainer(containerId);
    
    res.json({ message: 'Container recycled', containerId });
  } catch (error) {
    log.error(`Recycle container error: ${error.message}`);
    res.status(500).json({ error: 'Failed to recycle container' });
  }
});

/**
 * DELETE /api/containers/:containerId
 * Force remove a container
 */
router.delete('/:containerId', async (req, res) => {
  try {
    const { containerId } = req.params;
    
    // Remove from pool if it's there
    await Models.containerPool().deleteOne({ containerId });
    
    // Remove from mappings if assigned
    await Models.containerMappings().deleteOne({ containerId });
    
    // Force remove the container
    await DockerUtils.removeContainer(containerId, true);
    
    res.json({ message: 'Container removed', containerId });
  } catch (error) {
    log.error(`Remove container error: ${error.message}`);
    res.status(500).json({ error: 'Failed to remove container' });
  }
});

// ============================================
// MAPPINGS ENDPOINTS
// ============================================

/**
 * GET /api/containers/mappings
 * View all container mappings
 */
router.get('/mappings', async (req, res) => {
  try {
    const { status, type, teamId } = req.query;
    const query = {};
    
    if (status) query.status = status;
    if (type) query.type = type;
    if (teamId) query.teamId = teamId;
    
    const mappings = await Models.containerMappings().find(query).toArray();
    
    // Enrich with current Docker status
    const enrichedMappings = await Promise.all(mappings.map(async (mapping) => {
      const dockerStatus = await DockerUtils.getContainerStatus(mapping.containerId);
      return {
        ...mapping,
        dockerStatus
      };
    }));
    
    res.json({
      count: enrichedMappings.length,
      mappings: enrichedMappings
    });
  } catch (error) {
    log.error(`Get mappings error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get mappings' });
  }
});

/**
 * GET /api/containers/mappings/:projectId
 * Get mapping for a specific project
 */
router.get('/mappings/:projectId', async (req, res) => {
  try {
    const { projectId } = req.params;
    
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      return res.status(404).json({ error: 'No mapping found for project' });
    }
    
    const dockerStatus = await DockerUtils.getContainerStatus(mapping.containerId);
    const health = await DockerUtils.checkContainerHealth(mapping.containerId);
    
    res.json({
      mapping: {
        ...mapping,
        dockerStatus,
        health
      }
    });
  } catch (error) {
    log.error(`Get mapping error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get mapping' });
  }
});

// ============================================
// SYSTEM HEALTH ENDPOINTS
// ============================================

/**
 * GET /api/containers/health
 * Overall container system health check
 */
router.get('/health', async (req, res) => {
  try {
    const dockerAvailable = await DockerUtils.isDockerAvailable();
    const poolStats = await containerPool.getPoolStats();
    const activeMappings = await Models.containerMappings().countDocuments({ status: 'active' });
    
    const health = {
      docker: dockerAvailable ? 'healthy' : 'unavailable',
      pool: {
        status: poolStats.health.unhealthy === 0 ? 'healthy' : 'degraded',
        ...poolStats
      },
      activeContainers: activeMappings,
      timestamp: new Date()
    };
    
    const statusCode = dockerAvailable && poolStats.health.unhealthy === 0 ? 200 : 503;
    
    res.status(statusCode).json(health);
  } catch (error) {
    log.error(`Health check error: ${error.message}`);
    res.status(500).json({ 
      docker: 'unknown',
      pool: 'unknown',
      error: error.message 
    });
  }
});

/**
 * GET /api/containers/config
 * Get current container configuration
 */
router.get('/config', async (req, res) => {
  try {
    res.json({
      poolSizes: containerConfig.poolSize,
      images: containerConfig.images,
      supportedTypes: containerConfig.supportedTypes,
      typeAliases: containerConfig.typeAliases,
      lifecycle: containerConfig.lifecycle,
      resourceLimits: containerConfig.resourceLimits,
      portAllocation: containerConfig.portAllocation
    });
  } catch (error) {
    log.error(`Get config error: ${error.message}`);
    res.status(500).json({ error: 'Failed to get config' });
  }
});

module.exports = router;
