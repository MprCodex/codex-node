const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const containerService = require('../services/containerService');
const { socketLogger: log } = require('../utils/logger');
const { projectStreamProcesses, DEFAULT_WORKDIR, resolveWorkingDir } = require('./socketState');

/**
 * Register terminal-related socket handlers
 */
function registerTerminalHandlers(io, socket) {
  /**
   * Start streaming terminal output
   */
  socket.on('start-terminal', async (data) => {
    try {
      const { projectId } = socket;

      if (!projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const project = await Models.projects().findOne({ projectId });
      
      if (!project) {
        return socket.emit('error', { message: 'Project not found' });
      }

      // Ensure container is running
      let containerId = project.container?.containerId;
      if (project.container?.status !== 'running' || !containerId) {
        try {
          const details = await containerService.startContainer(projectId);
          containerId = details.containerId;
        } catch (err) {
          log.error(`Start terminal failed: ${err.message}`);
          return socket.emit('error', { message: 'Container is not running. Please start the container.' });
        }
      }

      // Stop existing stream if any
      if (projectStreamProcesses.has(projectId)) {
        projectStreamProcesses.get(projectId).kill();
      }

      // Start streaming logs
      const streamProcess = DockerUtils.streamLogs(containerId, (output) => {
        io.to(socket.currentRoom).emit('terminal-output', output);
      });

      projectStreamProcesses.set(projectId, streamProcess);

      socket.emit('terminal-started', { message: 'Terminal stream started' });
    } catch (error) {
      log.error(`Start terminal error: ${error.message}`);
      socket.emit('error', { message: 'Failed to start terminal' });
    }
  });

  /**
   * Execute command in container
   */
  socket.on('execute-command', async (data) => {
    try {
      const rawCommand = (data?.command || '').trim();
      const { projectId } = socket;

      if (!projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const project = await Models.projects().findOne({ projectId });
      
      if (!project) {
        return socket.emit('error', { message: 'Project not found' });
      }

      // Ensure container is running
      let containerId = project.container?.containerId;
      if (project.container?.status !== 'running' || !containerId) {
        try {
          const details = await containerService.startContainer(projectId);
          containerId = details.containerId;
        } catch (err) {
          log.error(`Execute command start-container failed: ${err.message}`);
          return socket.emit('error', { message: 'Container is not running. Please start the container.' });
        }
      }

      // Maintain a per-socket working directory so commands like "cd" work
      const currentCwd = socket.terminalCwd || DEFAULT_WORKDIR;

      // Handle standalone cd commands without spawning a shell
      const isSimpleCd =
        /^cd(\s+.*)?$/i.test(rawCommand) &&
        !rawCommand.includes('&&') &&
        !rawCommand.includes(';') &&
        !rawCommand.includes('|');

      if (!rawCommand) {
        return socket.emit('command-result', {
          code: 0,
          stdout: '',
          stderr: '',
          cwd: currentCwd
        });
      }

      if (isSimpleCd) {
        const targetDir = rawCommand.replace(/^cd\s*/i, '');
        const newCwd = resolveWorkingDir(currentCwd, targetDir);
        socket.terminalCwd = newCwd;

        socket.emit('command-result', {
          code: 0,
          stdout: '',
          stderr: '',
          cwd: newCwd
        });
        socket.emit('terminal-cwd', { cwd: newCwd });
        return;
      }

      const result = await DockerUtils.execInContainer(
        containerId,
        `cd ${currentCwd} && ${rawCommand}`
      );

      socket.emit('command-result', { ...result, cwd: currentCwd });
      socket.emit('terminal-cwd', { cwd: currentCwd });

      // Broadcast to team
      io.to(socket.currentRoom).emit('terminal-output', {
        type: 'stdout',
        data: result.stdout
      });

      if (result.stderr) {
        io.to(socket.currentRoom).emit('terminal-output', {
          type: 'stderr',
          data: result.stderr
        });
      }
    } catch (error) {
      log.error(`Execute command error: ${error.message}`);
      socket.emit('error', { message: 'Failed to execute command' });
    }
  });
}

module.exports = { registerTerminalHandlers };
