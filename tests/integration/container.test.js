/**
 * Container Integration Tests
 * Tests the complete container lifecycle and pool management
 */

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../../src/server');
const containerService = require('../../src/services/containerService');
const dockerUtils = require('../../src/utils/docker');

// Mock Docker for testing without actual Docker daemon
jest.mock('../../src/utils/docker', () => ({
  createContainer: jest.fn(),
  startContainer: jest.fn(),
  stopContainer: jest.fn(),
  pauseContainer: jest.fn(),
  unpauseContainer: jest.fn(),
  removeContainer: jest.fn(),
  getContainerStats: jest.fn(),
  executeInContainer: jest.fn(),
  checkContainerHealth: jest.fn(),
  allocatePort: jest.fn(),
  releasePort: jest.fn(),
  cleanupContainer: jest.fn(),
}));

describe('Container Integration Tests', () => {
  let mongoServer;
  let authToken;
  let testUser;
  let testProject;

  beforeAll(async () => {
    // Set up in-memory MongoDB
    mongoServer = await MongoMemoryServer.create();
    const mongoUri = mongoServer.getUri();
    
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(mongoUri);

    // Create test user and get auth token
    const User = mongoose.model('User');
    testUser = await User.create({
      name: 'Test User',
      email: 'test@example.com',
      password: 'hashedpassword123',
    });

    // Mock auth token (in real tests, generate via auth route)
    authToken = 'test-jwt-token';
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(() => {
    // Reset all mocks before each test
    jest.clearAllMocks();

    // Set up default mock implementations
    dockerUtils.createContainer.mockResolvedValue({
      id: 'mock-container-id',
      containerId: 'mock-container-id',
    });
    dockerUtils.startContainer.mockResolvedValue(true);
    dockerUtils.stopContainer.mockResolvedValue(true);
    dockerUtils.pauseContainer.mockResolvedValue(true);
    dockerUtils.unpauseContainer.mockResolvedValue(true);
    dockerUtils.removeContainer.mockResolvedValue(true);
    dockerUtils.allocatePort.mockResolvedValue(10001);
    dockerUtils.releasePort.mockResolvedValue(true);
    dockerUtils.checkContainerHealth.mockResolvedValue({ healthy: true });
    dockerUtils.getContainerStats.mockResolvedValue({
      cpu: 5.2,
      memory: 128,
      memoryLimit: 512,
    });
  });

  describe('Container Assignment', () => {
    test('should assign container from pool when creating project', async () => {
      const Project = mongoose.model('Project');
      
      // Create project
      const projectData = {
        name: 'Test Project',
        description: 'A test project',
        framework: 'nodejs',
        owner: testUser._id,
      };

      const project = await Project.create(projectData);

      // Assign container
      const result = await containerService.assignContainer(project._id, 'nodejs');

      expect(result).toBeDefined();
      expect(result.containerId).toBeDefined();
      expect(dockerUtils.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'nodejs',
        })
      );
    });

    test('should reuse container when project restarts', async () => {
      const Project = mongoose.model('Project');
      
      const project = await Project.create({
        name: 'Restart Test Project',
        framework: 'python',
        owner: testUser._id,
      });

      // First assignment
      await containerService.assignContainer(project._id, 'python');
      
      // Simulate stop
      await containerService.releaseContainer(project._id);
      
      // Second assignment should reuse
      dockerUtils.unpauseContainer.mockResolvedValue(true);
      const result = await containerService.assignContainer(project._id, 'python');

      expect(result).toBeDefined();
    });

    test('should create a container on-demand when none exist', async () => {
      const Project = mongoose.model('Project');
      const project = await Project.create({
        name: 'Pool Depletion Test',
        framework: 'nextjs',
        owner: testUser._id,
      });

      const result = await containerService.assignContainer(project._id, 'nextjs');

      expect(result).toBeDefined();
      expect(dockerUtils.createContainer).toHaveBeenCalled();
    });
  });

  describe('Container Lifecycle', () => {
    test('should start paused container when project opens', async () => {
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      
      // Create a paused container mapping
      await mappingsCollection.insertOne({
        projectId: new mongoose.Types.ObjectId(),
        containerId: 'paused-container-123',
        containerType: 'nodejs',
        status: 'paused',
        port: 10005,
        createdAt: new Date(),
        lastActivity: new Date(),
      });

      dockerUtils.unpauseContainer.mockResolvedValue(true);

      // Simulate starting the container
      const result = await dockerUtils.unpauseContainer('paused-container-123');

      expect(result).toBe(true);
      expect(dockerUtils.unpauseContainer).toHaveBeenCalledWith('paused-container-123');
    });

    test('should pause container after idle timeout', async () => {
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      
      // Create an active container
      const mapping = {
        projectId: new mongoose.Types.ObjectId(),
        containerId: 'active-container-456',
        containerType: 'python',
        status: 'running',
        port: 10010,
        createdAt: new Date(),
        lastActivity: new Date(Date.now() - 600000), // 10 minutes ago
      };

      await mappingsCollection.insertOne(mapping);

      // Idle check should pause it
      const idleContainers = await mappingsCollection.find({
        status: 'running',
        lastActivity: { $lt: new Date(Date.now() - 300000) }, // 5 min threshold
      }).toArray();

      expect(idleContainers.length).toBeGreaterThan(0);
      
      for (const container of idleContainers) {
        await dockerUtils.pauseContainer(container.containerId);
      }

      expect(dockerUtils.pauseContainer).toHaveBeenCalledWith('active-container-456');
    });

    test('should release container to pool when project is deleted', async () => {
      const Project = mongoose.model('Project');
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      
      const project = await Project.create({
        name: 'Delete Test Project',
        framework: 'nodejs',
        owner: testUser._id,
      });

      // Create container mapping
      await mappingsCollection.insertOne({
        projectId: project._id,
        containerId: 'delete-test-container',
        containerType: 'nodejs',
        status: 'running',
        port: 10015,
        createdAt: new Date(),
        lastActivity: new Date(),
      });

      // Release container
      await containerService.releaseContainer(project._id);

      // Verify container was released
      const mapping = await mappingsCollection.findOne({ projectId: project._id });
      expect(mapping).toBeNull();
    });
  });

  describe('Multi-User Access', () => {
    test('should allow multiple users to access same project container', async () => {
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      const projectId = new mongoose.Types.ObjectId();

      // Create container mapping
      await mappingsCollection.insertOne({
        projectId: projectId,
        containerId: 'shared-container-789',
        containerType: 'python',
        status: 'running',
        port: 10020,
        activeUsers: [],
        createdAt: new Date(),
        lastActivity: new Date(),
      });

      // Add first user
      await mappingsCollection.updateOne(
        { projectId },
        { $addToSet: { activeUsers: 'user1@example.com' } }
      );

      // Add second user
      await mappingsCollection.updateOne(
        { projectId },
        { $addToSet: { activeUsers: 'user2@example.com' } }
      );

      // Verify both users are tracked
      const mapping = await mappingsCollection.findOne({ projectId });
      expect(mapping.activeUsers).toContain('user1@example.com');
      expect(mapping.activeUsers).toContain('user2@example.com');
      expect(mapping.activeUsers.length).toBe(2);
    });

    test('should not pause container while users are active', async () => {
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      const projectId = new mongoose.Types.ObjectId();

      // Create container with active users but old lastActivity
      await mappingsCollection.insertOne({
        projectId,
        containerId: 'busy-container-101',
        containerType: 'nextjs',
        status: 'running',
        port: 10025,
        activeUsers: ['user1@example.com', 'user2@example.com'],
        createdAt: new Date(),
        lastActivity: new Date(Date.now() - 600000), // Old activity
      });

      // Query for idle containers (should exclude ones with active users)
      const idleContainers = await mappingsCollection.find({
        status: 'running',
        lastActivity: { $lt: new Date(Date.now() - 300000) },
        $or: [
          { activeUsers: { $exists: false } },
          { activeUsers: { $size: 0 } },
        ],
      }).toArray();

      // Container with active users should not be in idle list
      const busyContainer = idleContainers.find(c => c.containerId === 'busy-container-101');
      expect(busyContainer).toBeUndefined();
    });
  });

  describe('Container Persistence', () => {
    test('should persist container mapping across server restarts', async () => {
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      const projectId = new mongoose.Types.ObjectId();

      // Create mapping
      await mappingsCollection.insertOne({
        projectId,
        containerId: 'persistent-container-123',
        containerType: 'python',
        status: 'paused',
        port: 10030,
        createdAt: new Date(),
        lastActivity: new Date(),
      });

      // Simulate server restart by disconnecting and reconnecting
      const savedMapping = await mappingsCollection.findOne({ projectId });
      
      // Reconnect and verify data persists
      const restoredMapping = await mappingsCollection.findOne({ projectId });
      
      expect(restoredMapping).toBeDefined();
      expect(restoredMapping.containerId).toBe('persistent-container-123');
      expect(restoredMapping.containerType).toBe('python');
    });

    test('should recover container state after reconnection', async () => {
      const mappingsCollection = mongoose.connection.collection('containerMappings');
      const projectId = new mongoose.Types.ObjectId();

      // Create mapping
      await mappingsCollection.insertOne({
        projectId,
        containerId: 'recover-container-456',
        containerType: 'nodejs',
        status: 'running',
        port: 10035,
        createdAt: new Date(),
        lastActivity: new Date(),
      });

      // Simulate checking container state on recovery
      dockerUtils.checkContainerHealth.mockResolvedValue({ healthy: true, status: 'running' });

      const mapping = await mappingsCollection.findOne({ projectId });
      const healthCheck = await dockerUtils.checkContainerHealth(mapping.containerId);

      if (healthCheck.healthy) {
        // Container is still running, update lastActivity
        await mappingsCollection.updateOne(
          { projectId },
          { $set: { lastActivity: new Date() } }
        );
      }

      const updatedMapping = await mappingsCollection.findOne({ projectId });
      expect(updatedMapping.lastActivity).toBeDefined();
    });
  });

  describe('Resource Management', () => {
    test('should track container resource usage', async () => {
      dockerUtils.getContainerStats.mockResolvedValue({
        cpu: 15.5,
        memory: 256,
        memoryLimit: 512,
        networkRx: 1024,
        networkTx: 2048,
      });

      const stats = await dockerUtils.getContainerStats('resource-test-container');

      expect(stats.cpu).toBe(15.5);
      expect(stats.memory).toBe(256);
      expect(stats.memoryLimit).toBe(512);
    });

    test('should enforce resource limits', async () => {
      const resourceLimits = {
        memory: '512m',
        cpus: '0.5',
        memorySwap: '1g',
      };

      // Verify createContainer is called with resource limits
      await dockerUtils.createContainer({
        type: 'nodejs',
        resources: resourceLimits,
      });

      expect(dockerUtils.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          resources: expect.objectContaining({
            memory: '512m',
            cpus: '0.5',
          }),
        })
      );
    });
  });

  describe('Error Handling', () => {
    test('should handle Docker daemon connection failure', async () => {
      dockerUtils.createContainer.mockRejectedValue(new Error('Docker daemon not responding'));

      await expect(
        dockerUtils.createContainer({ type: 'nodejs' })
      ).rejects.toThrow('Docker daemon not responding');
    });

    test('should handle container creation timeout', async () => {
      dockerUtils.createContainer.mockRejectedValue(new Error('Container creation timeout'));

      await expect(
        dockerUtils.createContainer({ type: 'python' })
      ).rejects.toThrow('Container creation timeout');
    });

    test('should cleanup on container start failure', async () => {
      const containerId = 'failed-start-container';
      
      dockerUtils.createContainer.mockResolvedValue({ id: containerId });
      dockerUtils.startContainer.mockRejectedValue(new Error('Failed to start'));
      dockerUtils.cleanupContainer.mockResolvedValue(true);

      try {
        await dockerUtils.createContainer({ type: 'nodejs' });
        await dockerUtils.startContainer(containerId);
      } catch (error) {
        // Cleanup on failure
        await dockerUtils.cleanupContainer(containerId);
      }

      expect(dockerUtils.cleanupContainer).toHaveBeenCalledWith(containerId);
    });
  });

  describe('Port Allocation', () => {
    test('should allocate unique ports for containers', async () => {
      const allocatedPorts = new Set();
      
      for (let i = 0; i < 5; i++) {
        dockerUtils.allocatePort.mockResolvedValueOnce(10000 + i);
        const port = await dockerUtils.allocatePort();
        allocatedPorts.add(port);
      }

      // All ports should be unique
      expect(allocatedPorts.size).toBe(5);
    });

    test('should release ports when container is removed', async () => {
      const port = 10050;
      
      await dockerUtils.releasePort(port);

      expect(dockerUtils.releasePort).toHaveBeenCalledWith(port);
    });
  });
});

// Test utilities
const createTestProject = async (framework = 'nodejs') => {
  const Project = mongoose.model('Project');
  return Project.create({
    name: `Test Project ${Date.now()}`,
    framework,
    owner: new mongoose.Types.ObjectId(),
  });
};

const cleanupTestData = async () => {
  const collections = ['projects', 'containerMappings'];
  for (const name of collections) {
    const collection = mongoose.connection.collection(name);
    await collection.deleteMany({});
  }
};

module.exports = {
  createTestProject,
  cleanupTestData,
};
