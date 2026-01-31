require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const { connectDB } = require('./config/database');
const { initializeSocketHandlers } = require('./sockets');
const errorHandler = require('./middleware/errorHandler');
const { Models } = require('./models');

// Import routes
const authRoutes = require('./routes/auth.routes');
const projectRoutes = require('./routes/project.routes');
const teamRoutes = require('./routes/team.routes');
const fileRoutes = require('./routes/file.routes');
const containerRoutes = require('./routes/container.routes');

// Import container components
const containerPool = require('./utils/containerPool');
const poolMonitor = require('./jobs/containerPoolMonitor');
const idleCheck = require('./jobs/containerIdleCheck');

const app = express();
const server = http.createServer(app);

// Socket.io configuration
const io = socketIo(server, {
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:5173'],
    methods: ['GET', 'POST'],
    credentials: true
  }
});

// Middleware
app.use(helmet());
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:5173'],
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  console.log('Headers:', req.headers);
  console.log('Body:', req.body);
  next();
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/containers', containerRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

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
    console.log('✓ Database connected');

    // Initialize container indexes
    await Models.initializeContainerIndexes();
    console.log('✓ Container indexes initialized');

    // Initialize container pool (optional - can be enabled in production)
    if (process.env.ENABLE_CONTAINER_POOL === 'true') {
      try {
        await containerPool.initialize();
        console.log('✓ Container pool initialized');

        // Start background jobs
        poolMonitor.start();
        idleCheck.start();
        console.log('✓ Background jobs started');
      } catch (containerError) {
        console.warn('⚠ Container pool initialization failed:', containerError.message);
        console.warn('⚠ Container features will be limited. Ensure Docker is running and images are built.');
      }
    } else {
      console.log('ℹ Container pool disabled. Set ENABLE_CONTAINER_POOL=true to enable.');
    }

    // Start listening
    server.listen(PORT, () => {
      console.log(`✓ Server running on port ${PORT}`);
      console.log(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

// Graceful shutdown
const gracefulShutdown = async (signal) => {
  console.log(`\n${signal} received. Shutting down gracefully...`);
  
  // Stop background jobs
  if (process.env.ENABLE_CONTAINER_POOL === 'true') {
    poolMonitor.stop();
    idleCheck.stop();
    console.log('✓ Background jobs stopped');
  }
  
  // Close server
  server.close(async () => {
    console.log('✓ HTTP server closed');
    
    // Cleanup container pool if enabled
    if (process.env.ENABLE_CONTAINER_POOL === 'true') {
      try {
        console.log('Cleaning up container pool...');
        await containerPool.cleanup();
        console.log('✓ Container pool cleaned up');
      } catch (error) {
        console.error('Error cleaning up container pool:', error.message);
      }
    }
    
    // Close database connection
    try {
      const { closeDB } = require('./config/database');
      await closeDB();
      console.log('✓ Database connection closed');
    } catch (error) {
      console.error('Error closing database:', error.message);
    }
    
    console.log('✓ Server shutdown complete');
    process.exit(0);
  });
  
  // Force exit after 30 seconds
  setTimeout(() => {
    console.error('⚠ Forced shutdown after timeout');
    process.exit(1);
  }, 30000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startServer();

module.exports = { app, server, io };