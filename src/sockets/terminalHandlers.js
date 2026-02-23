const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const containerService = require('../services/containerService');
const { socketLogger: log } = require('../utils/logger');
const { projectStreamProcesses, DEFAULT_WORKDIR, resolveWorkingDir } = require('./socketState');

// Track running processes per socket so they can be killed on disconnect or new command
const activeProcesses = new Map(); // socketId -> child_process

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

      // Send current working directory for prompt
      const cwd = socket.terminalCwd || DEFAULT_WORKDIR;
      socket.emit('terminal-started', { message: 'Terminal stream started', cwd });
      socket.emit('terminal-cwd', { cwd });
    } catch (error) {
      log.error(`Start terminal error: ${error.message}`);
      socket.emit('error', { message: 'Failed to start terminal' });
    }
  });

  /**
   * Execute command in container with live streaming output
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

      // Handle empty command
      if (!rawCommand) {
        return socket.emit('command-result', {
          code: 0,
          stdout: '',
          stderr: '',
          cwd: currentCwd
        });
      }

      // Handle standalone cd commands without spawning a shell
      const isSimpleCd =
        /^cd(\s+.*)?$/i.test(rawCommand) &&
        !rawCommand.includes('&&') &&
        !rawCommand.includes(';') &&
        !rawCommand.includes('|');

      if (isSimpleCd) {
        const targetDir = rawCommand.replace(/^cd\s*/i, '').trim();
        const newCwd = resolveWorkingDir(currentCwd, targetDir);

        // Verify the directory exists inside the container
        const checkResult = await DockerUtils.execInContainer(
          containerId,
          `[ -d "${newCwd}" ] && echo "OK" || echo "FAIL"`
        );

        if (checkResult.stdout.trim() === 'FAIL') {
          socket.emit('command-result', {
            code: 1,
            stdout: '',
            stderr: `bash: cd: ${targetDir || '~'}: No such file or directory`,
            cwd: currentCwd
          });
          socket.emit('terminal-cwd', { cwd: currentCwd });
          return;
        }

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

      // Kill any previously running process for this socket
      if (activeProcesses.has(socket.id)) {
        try {
          activeProcesses.get(socket.id).kill();
        } catch (_) { /* ignore */ }
        activeProcesses.delete(socket.id);
      }

      // Use streaming exec so output appears in real-time
      const { process: execProc, done } = DockerUtils.streamExecInContainer(
        containerId,
        `cd ${currentCwd} && ${rawCommand}`,
        (chunk) => {
          // Send each chunk live to the client
          socket.emit('terminal-output', chunk);
          // Also broadcast to room for collaboration
          socket.to(socket.currentRoom).emit('terminal-output', chunk);
        }
      );

      activeProcesses.set(socket.id, execProc);

      // Wait for process to finish
      const { code } = await done;
      activeProcesses.delete(socket.id);

      // After the command tries to detect if cwd changed (e.g. a script that does cd internally)
      // We read the final cwd from the container using a quick exec
      // But we keep the original cwd since the sub-shell doesn't persist
      socket.emit('command-result', {
        code,
        stdout: '',   // already streamed
        stderr: '',   // already streamed
        cwd: currentCwd
      });
      socket.emit('terminal-cwd', { cwd: currentCwd });

    } catch (error) {
      log.error(`Execute command error: ${error.message}`);
      socket.emit('error', { message: 'Failed to execute command' });
    }
  });

  /**
   * Handle Ctrl+C — kill the running process
   */
  socket.on('terminal-kill', () => {
    if (activeProcesses.has(socket.id)) {
      try {
        activeProcesses.get(socket.id).kill('SIGINT');
      } catch (_) { /* ignore */ }
      activeProcesses.delete(socket.id);
      socket.emit('terminal-output', { type: 'stderr', data: '^C\n' });
      const cwd = socket.terminalCwd || DEFAULT_WORKDIR;
      socket.emit('command-result', { code: 130, stdout: '', stderr: '', cwd });
    }
  });

  // Cleanup on disconnect
  socket.on('disconnect', () => {
    if (activeProcesses.has(socket.id)) {
      try {
        activeProcesses.get(socket.id).kill();
      } catch (_) { /* ignore */ }
      activeProcesses.delete(socket.id);
    }
  });
}

module.exports = { registerTerminalHandlers };
