require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const { connectDB, closeDB } = require('./config/database');
const { initializeSocketHandlers } = require('./sockets');
const { errorHandler, notFoundHandler, requestLogger } = require('./middleware/errorHandler');
const { Models } = require('./models');
const { serverLogger: log } = require('./utils/logger');
const { ensureProjectsDir, resolveProjectsBasePath } = require('./utils/projectPath');

// Import routes
const authRoutes = require('./routes/auth.routes');
const projectRoutes = require('./routes/project.routes');
const teamRoutes = require('./routes/team.routes');
const fileRoutes = require('./routes/file.routes');
const containerRoutes = require('./routes/container.routes');

// AI modules
const { aiRoutes } = require('./ai-modules');

// Import container components
const containerPool = require('./utils/containerPool');
const poolMonitor = require('./jobs/containerPoolMonitor');
const idleCheck = require('./jobs/containerIdleCheck');
const resourceMonitor = require('./jobs/resourceMonitor');
const onDemandContainerService = require('./services/onDemandContainerService');
const containerService = require('./services/containerService');
const DockerUtils = require('./utils/docker');

// Import new services
const portManager = require('./utils/portManager');
const terminalService = require('./services/terminalService');
const containerConfig = require('./config/containerConfig');

const {
  NODE_ENV,
  PORT: PORT_ENV,
  ENABLE_REQUEST_LOGGING,
  ENABLE_CONTAINER_POOL,
  DISABLE_CONTAINER_POOL,
  CORS_ALLOW_ALL,
  CORS_ALLOWED_ORIGINS,
  REQUEST_BODY_LIMIT
} = process.env;

// Flag: enable pool only if explicitly set and not disabled
const USE_CONTAINER_POOL = ENABLE_CONTAINER_POOL === 'true' && DISABLE_CONTAINER_POOL !== 'true';
const JSON_BODY_LIMIT = REQUEST_BODY_LIMIT || '10mb';
const ALLOW_ALL_ORIGINS = CORS_ALLOW_ALL !== 'false';
const ALLOWED_ORIGINS = (CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = express();
const server = http.createServer(app);

// Trust proxy so secure cookies work correctly behind ngrok/other proxies
app.set('trust proxy', 1);

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
];

const buildCorsOptions = () => {
  const allowlist = ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : DEFAULT_DEV_ORIGINS;
  const allowAll = ALLOW_ALL_ORIGINS || allowlist.includes('*');

  const origin = allowAll
    ? true
    : (reqOrigin, callback) => {
        if (!reqOrigin) return callback(null, true);
        const isAllowed = allowlist.includes(reqOrigin);
        return callback(null, isAllowed);
      };

  return {
    origin,
    methods: '*',
    allowedHeaders: '*',
    credentials: true
  };
};

const corsOptions = buildCorsOptions();

const io = socketIo(server, { cors: corsOptions });

log.info(
  `Socket/HTTP allowed origins: ${ALLOW_ALL_ORIGINS ? '*' : ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS.join(', ') : DEFAULT_DEV_ORIGINS.join(', ')}`
);

// Make Socket.io instance available to route handlers
app.set('io', io);

// Middleware
app.use(helmet());
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));

// Request logging middleware (only in development or if enabled)
if (NODE_ENV !== 'production' || ENABLE_REQUEST_LOGGING === 'true') {
  app.use(requestLogger);
}

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    const portStats = portManager.getStats();
    const systemStats = await resourceMonitor.getSystemStats();

    res.json({ 
      status: 'ok', 
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      ports: portStats,
      system: systemStats
    });
  } catch (error) {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      error: error.message
    });
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/containers', containerRoutes);
app.use('/api/ai', aiRoutes);

// 404 handler for undefined routes
app.use(notFoundHandler);

// Error handling middleware (must be last)
app.use(errorHandler);

// Initialize Socket.io handlers
initializeSocketHandlers(io);

// Start server
const PORT = PORT_ENV || 3000;

const listen = () =>
  new Promise((resolve, reject) => {
    server.listen(PORT, () => {
      log.success(`Server running on port ${PORT}`);
      log.info(`Environment: ${NODE_ENV || 'development'}`);
      log.info(`Projects base path: ${resolveProjectsBasePath()}`);
      resolve();
    });
    server.on('error', reject);
  });

const startServer = async () => {
  try {
    // Connect to MongoDB
    await connectDB();
    log.success('Database connected');

    // Initialize all database indexes
    await Models.initializeIndexes();
    log.success('Database indexes initialized');

    // Initialize container indexes (legacy support)
    await Models.initializeContainerIndexes();
    log.success('Container indexes initialized');

    // Initialize port manager
    await portManager.initialize();
    log.success('Port manager initialized');

    // Prepare projects directory (runs in parallel with container init)
    const projectsDirReady = ensureProjectsDir();

    // Initialize container system
    // USE_CONTAINER_POOL=true uses the pre-warmed pool (many containers at startup)
    // USE_CONTAINER_POOL=false uses on-demand containers (only images ready, no containers)
    if (USE_CONTAINER_POOL) {
      try {
        await Promise.all([
          projectsDirReady,
          containerPool.initialize()
        ]);
        log.success('Container pool initialized (pre-warmed mode)');

        // Start background jobs for pool management
        poolMonitor.start();
        idleCheck.start();
        log.success('Container pool background jobs started');
      } catch (containerError) {
        log.warn('Container pool initialization failed:', containerError);
        log.warn('Falling back to on-demand container mode');
        // Fall back to on-demand mode
        await Promise.all([
          projectsDirReady,
          onDemandContainerService.initialize()
        ]);
        log.success('On-demand container service initialized (fallback)');
      }
    } else {
      // On-demand mode - just ensure images are ready, no running containers
      try {
        await Promise.all([
          projectsDirReady,
          onDemandContainerService.initialize()
        ]);
        log.success('On-demand container service initialized (no pre-created containers)');
      } catch (containerError) {
        log.warn('On-demand container service failed:', containerError);
        log.warn('Container features will be limited. Ensure Docker is running and images are built.');
        // Still ensure the projects directory exists/writable
        await projectsDirReady;
      }
    }

    // Start resource monitor (always enabled)
    resourceMonitor.start();
    log.success('Resource monitor started');

    // Initialize terminal service indexes
    await terminalService.initializeIndexes();
    await resourceMonitor.initializeIndexes();
    log.success('Service indexes initialized');

    // Start listening
    await listen();
  } catch (error) {
    log.error('Failed to start server:', error);
    process.exit(1);
  }
};

// Graceful shutdown
let shuttingDown = false;
const gracefulShutdown = async (signal) => {
  if (shuttingDown) {
    log.info(`Shutdown already in progress (${signal})`);
    return;
  }
  shuttingDown = true;
  log.info(`${signal} received. Shutting down gracefully...`);
  
  // Stop background jobs
  resourceMonitor.stop();
  log.success('Resource monitor stopped');

  if (USE_CONTAINER_POOL) {
    poolMonitor.stop();
    idleCheck.stop();
    log.success('Container pool jobs stopped');
  }

  // Cleanup terminal sessions
  terminalService.cleanup();
  log.success('Terminal sessions cleaned up');

  // Stop all project containers (do not remove)
  try {
    const mappings = await Models.containerMappings().find({}).toArray();
    for (const m of mappings) {
      try {
        await containerService.stopContainer(m.projectId, false);
      } catch (err) {
        log.warn(`Failed to stop container ${m.containerId}: ${err.message}`);
      }
    }
    log.success('All project containers stopped');
  } catch (err) {
    log.error('Error stopping containers during shutdown:', err);
  }

  // Fallback: force-stop any containers still running with the project prefix
  try {
    const prefix = containerConfig.naming.projectPrefix;
    const projectContainers = await DockerUtils.listContainers(`${prefix}-`);
    if (projectContainers.length) {
      log.info(`Force stopping ${projectContainers.length} project containers...`);
      for (const c of projectContainers) {
        const id = c.ID || c.Id || c.IdHash || c.ContainerID || c.ContainerId;
        if (!id) continue;
        try {
          await DockerUtils.removeContainer(id, true);
          log.info(`Removed project container ${id}`);
        } catch (err) {
          log.error(`Failed to remove project container ${id}: ${err.message}`);
        }
      }
    }
  } catch (err) {
    log.error('Error force stopping project containers:', err);
  }
  
  // Close server
  server.close(async () => {
    log.success('HTTP server closed');
    
    // Cleanup port manager
    try {
      await portManager.cleanup();
      log.success('Port manager cleaned up');
    } catch (error) {
      log.error('Error cleaning up port manager:', error);
    }
    
    // Cleanup container pool if enabled
    if (USE_CONTAINER_POOL) {
      try {
        log.info('Cleaning up container pool...');
        await containerPool.cleanup();
        log.success('Container pool cleaned up');
      } catch (error) {
        log.error('Error cleaning up container pool:', error);
      }
    }
    
    // Close database connection
    try {
      await closeDB();
      log.success('Database connection closed');
    } catch (error) {
      log.error('Error closing database:', error);
    }
    
    log.success('Server shutdown complete');
    process.exit(0);
  });
  
  // Force exit after 30 seconds
  setTimeout(() => {
    log.error('Forced shutdown after timeout');
    process.exit(1);
  }, 30000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startServer();

module.exports = { app, server, io };