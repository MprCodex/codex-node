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

// Import new services
const portManager = require('./utils/portManager');
const terminalService = require('./services/terminalService');

// Flag: enable pool only if explicitly set and not disabled
const USE_CONTAINER_POOL = process.env.ENABLE_CONTAINER_POOL === 'true' && process.env.DISABLE_CONTAINER_POOL !== 'true';

const app = express();
const server = http.createServer(app);

// Socket.io configuration
const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
];

const allowAllOrigins = process.env.ALLOWED_ORIGINS === '*';
const parsedOrigins = !allowAllOrigins && process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
  : null;

const corsOrigins = allowAllOrigins
  ? '*'
  : (parsedOrigins && parsedOrigins.length > 0 ? parsedOrigins : DEFAULT_DEV_ORIGINS);
const corsOptions = {
  origin: corsOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  credentials: !allowAllOrigins
};

const io = socketIo(server, {
  cors: corsOptions
});

const allowedOriginsDescription = Array.isArray(corsOrigins) ? corsOrigins.join(', ') : corsOrigins;
log.info(`Socket/HTTP allowed origins: ${allowedOriginsDescription}`);

// Make Socket.io instance available to route handlers
app.set('io', io);

// Middleware
app.use(helmet());
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging middleware (only in development or if enabled)
if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_REQUEST_LOGGING === 'true') {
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
const PORT = process.env.PORT || 3000;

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
    server.listen(PORT, () => {
      log.success(`Server running on port ${PORT}`);
      log.info(`Environment: ${process.env.NODE_ENV || 'development'}`);
      log.info(`Projects base path: ${resolveProjectsBasePath()}`);
    });
  } catch (error) {
    log.error('Failed to start server:', error);
    process.exit(1);
  }
};

// Graceful shutdown
const gracefulShutdown = async (signal) => {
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