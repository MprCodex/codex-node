/**
 * Terminal Service
 * Handles terminal command history and session management
 */

const { v4: uuidv4 } = require('uuid');
const { Models } = require('../models');
const { terminalLogger: log } = require('../utils/logger');

class TerminalService {
  constructor() {
    this.activeSessions = new Map(); // projectId -> { process, subscribers: Set }
  }

  /**
   * Save command to history
   * @param {string} projectId - Project ID
   * @param {string} userId - User who executed the command
   * @param {string} command - Command that was executed
   * @param {Object} output - Command output
   * @param {number} exitCode - Exit code
   */
  async saveCommand(projectId, userId, command, output, exitCode) {
    try {
      const commandDoc = {
        commandId: uuidv4(),
        projectId,
        userId,
        command,
        stdout: output?.stdout || '',
        stderr: output?.stderr || '',
        exitCode,
        executedAt: new Date()
      };

      await this.commandHistory().insertOne(commandDoc);
      
      log.debug(`Command saved for project ${projectId}`);
      return commandDoc;

    } catch (error) {
      log.error('Failed to save command:', error);
      // Don't throw - command history is non-critical
      return null;
    }
  }

  /**
   * Get command history for a project
   * @param {string} projectId - Project ID
   * @param {Object} options - Query options
   * @returns {Promise<Array>} Command history
   */
  async getCommandHistory(projectId, options = {}) {
    const { limit = 50, skip = 0, userId = null } = options;

    try {
      const query = { projectId };
      
      if (userId) {
        query.userId = userId;
      }

      const history = await this.commandHistory()
        .find(query)
        .sort({ executedAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();

      return history;

    } catch (error) {
      log.error('Failed to get command history:', error);
      return [];
    }
  }

  /**
   * Get recent commands (for autocomplete/suggestions)
   * @param {string} projectId - Project ID
   * @param {string} prefix - Command prefix to match
   * @param {number} limit - Max results
   * @returns {Promise<Array>} Matching commands
   */
  async getCommandSuggestions(projectId, prefix = '', limit = 10) {
    try {
      const query = { projectId };
      
      if (prefix) {
        query.command = { $regex: `^${this.escapeRegex(prefix)}`, $options: 'i' };
      }

      // Get unique commands
      const suggestions = await this.commandHistory()
        .aggregate([
          { $match: query },
          { $group: { _id: '$command', lastUsed: { $max: '$executedAt' }, count: { $sum: 1 } } },
          { $sort: { count: -1, lastUsed: -1 } },
          { $limit: limit },
          { $project: { command: '$_id', lastUsed: 1, count: 1, _id: 0 } }
        ])
        .toArray();

      return suggestions;

    } catch (error) {
      log.error('Failed to get suggestions:', error);
      return [];
    }
  }

  /**
   * Clear command history for a project
   * @param {string} projectId - Project ID
   * @param {string} userId - Optional: only clear for specific user
   */
  async clearCommandHistory(projectId, userId = null) {
    try {
      const query = { projectId };
      
      if (userId) {
        query.userId = userId;
      }

      const result = await this.commandHistory().deleteMany(query);
      
      log.info(`Cleared ${result.deletedCount} commands for project ${projectId}`);
      return { success: true, deletedCount: result.deletedCount };

    } catch (error) {
      log.error('Failed to clear command history:', error);
      throw error;
    }
  }

  /**
   * Get terminal session statistics
   * @param {string} projectId - Project ID
   */
  async getSessionStats(projectId) {
    try {
      const stats = await this.commandHistory()
        .aggregate([
          { $match: { projectId } },
          {
            $group: {
              _id: '$projectId',
              totalCommands: { $sum: 1 },
              uniqueCommands: { $addToSet: '$command' },
              uniqueUsers: { $addToSet: '$userId' },
              successCount: {
                $sum: { $cond: [{ $eq: ['$exitCode', 0] }, 1, 0] }
              },
              errorCount: {
                $sum: { $cond: [{ $ne: ['$exitCode', 0] }, 1, 0] }
              },
              firstCommand: { $min: '$executedAt' },
              lastCommand: { $max: '$executedAt' }
            }
          },
          {
            $project: {
              _id: 0,
              totalCommands: 1,
              uniqueCommandCount: { $size: '$uniqueCommands' },
              uniqueUserCount: { $size: '$uniqueUsers' },
              successCount: 1,
              errorCount: 1,
              successRate: {
                $cond: [
                  { $eq: ['$totalCommands', 0] },
                  0,
                  { $multiply: [{ $divide: ['$successCount', '$totalCommands'] }, 100] }
                ]
              },
              firstCommand: 1,
              lastCommand: 1
            }
          }
        ])
        .toArray();

      return stats[0] || {
        totalCommands: 0,
        uniqueCommandCount: 0,
        uniqueUserCount: 0,
        successCount: 0,
        errorCount: 0,
        successRate: 0,
        firstCommand: null,
        lastCommand: null
      };

    } catch (error) {
      log.error('Failed to get session stats:', error);
      return null;
    }
  }

  /**
   * Register active terminal session
   * @param {string} projectId - Project ID
   * @param {Object} process - Terminal process
   */
  registerSession(projectId, process) {
    if (this.activeSessions.has(projectId)) {
      // Kill existing session
      const existing = this.activeSessions.get(projectId);
      if (existing.process && !existing.process.killed) {
        existing.process.kill();
      }
    }

    this.activeSessions.set(projectId, {
      process,
      subscribers: new Set(),
      startedAt: new Date()
    });

    log.debug(`Terminal session registered for project ${projectId}`);
  }

  /**
   * Add subscriber to terminal session
   * @param {string} projectId - Project ID
   * @param {string} socketId - Socket ID to subscribe
   */
  addSubscriber(projectId, socketId) {
    const session = this.activeSessions.get(projectId);
    if (session) {
      session.subscribers.add(socketId);
      log.debug(`Added subscriber ${socketId} to project ${projectId}`);
    }
  }

  /**
   * Remove subscriber from terminal session
   * @param {string} projectId - Project ID
   * @param {string} socketId - Socket ID to unsubscribe
   */
  removeSubscriber(projectId, socketId) {
    const session = this.activeSessions.get(projectId);
    if (session) {
      session.subscribers.delete(socketId);
      log.debug(`Removed subscriber ${socketId} from project ${projectId}`);

      // If no subscribers left, consider closing the session
      if (session.subscribers.size === 0) {
        log.debug(`No subscribers left for project ${projectId}`);
      }
    }
  }

  /**
   * Get active session for project
   * @param {string} projectId - Project ID
   */
  getSession(projectId) {
    return this.activeSessions.get(projectId);
  }

  /**
   * Close terminal session
   * @param {string} projectId - Project ID
   */
  closeSession(projectId) {
    const session = this.activeSessions.get(projectId);
    if (session) {
      if (session.process && !session.process.killed) {
        session.process.kill();
      }
      this.activeSessions.delete(projectId);
      log.debug(`Terminal session closed for project ${projectId}`);
    }
  }

  /**
   * Get all active sessions
   */
  getActiveSessions() {
    const sessions = [];
    for (const [projectId, session] of this.activeSessions) {
      sessions.push({
        projectId,
        subscriberCount: session.subscribers.size,
        startedAt: session.startedAt,
        isAlive: session.process && !session.process.killed
      });
    }
    return sessions;
  }

  /**
   * Cleanup all sessions
   */
  cleanup() {
    for (const [projectId, session] of this.activeSessions) {
      if (session.process && !session.process.killed) {
        session.process.kill();
      }
    }
    this.activeSessions.clear();
    log.info('All terminal sessions cleaned up');
  }

  /**
   * Get command history collection
   */
  commandHistory() {
    return Models.getDB().collection('commandHistory');
  }

  /**
   * Initialize indexes for command history
   */
  async initializeIndexes() {
    try {
      const collection = this.commandHistory();

      await collection.createIndex({ projectId: 1, executedAt: -1 });
      await collection.createIndex({ projectId: 1, userId: 1 });
      await collection.createIndex({ projectId: 1, command: 1 });
      
      // TTL index - auto-delete commands older than 30 days
      await collection.createIndex(
        { executedAt: 1 },
        { expireAfterSeconds: 30 * 24 * 60 * 60 }
      );

      log.info('Indexes initialized');
    } catch (error) {
      log.error('Failed to initialize indexes:', error);
    }
  }

  /**
   * Escape regex special characters
   */
  escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}

module.exports = new TerminalService();
