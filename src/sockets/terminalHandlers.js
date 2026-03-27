const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const containerService = require('../services/containerService');
const fileService = require('../services/fileService');
const { socketLogger: log } = require('../utils/logger');
const { projectStreamProcesses, DEFAULT_WORKDIR, resolveWorkingDir } = require('./socketState');

// Track running processes per socket so they can be killed on disconnect or new command
const activeProcesses = new Map(); // socketId -> child_process

// Matches common dev-server "I'm listening" output lines.
// Captures the internal port number so we can map it to the host port.
// Handles: localhost:PORT, 127.0.0.1:PORT, 0.0.0.0:PORT
const SERVER_READY_REGEX = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/i;

function interruptProcess(socketId, signal = 'SIGTERM') {
  const proc = activeProcesses.get(socketId);
  if (!proc) return false;

  let interrupted = false;

  // For interactive TTY commands, sending ETX behaves like real Ctrl+C.
  if (proc.stdin && !proc.stdin.destroyed) {
    try {
      proc.stdin.write('\x03');
      interrupted = true;
    } catch (_) { /* ignore */ }
  }

  try {
    proc.kill(signal);
    interrupted = true;
  } catch (_) { /* ignore */ }

  return interrupted;
}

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
        interruptProcess(socket.id);
        activeProcesses.delete(socket.id);
      }

      // Use streaming exec so output appears in real-time
      let previewUrlEmitted = false;

      const { process: execProc, done } = DockerUtils.streamExecInContainer(
        containerId,
        `cd ${currentCwd} && ${rawCommand}`,
        async (chunk) => {
          // Send each chunk live to the client
          socket.emit('terminal-output', chunk);
          // Also broadcast to room for collaboration
          socket.to(socket.currentRoom).emit('terminal-output', chunk);

          // Detect when a dev server announces it's ready and inject a preview URL.
          // Only emit once per command run to avoid spamming on repeated log lines.
          if (!previewUrlEmitted && chunk.type === 'stdout' && chunk.data) {
            const portMatch = chunk.data.match(SERVER_READY_REGEX);
            if (portMatch) {
              previewUrlEmitted = true;
              try {
                const mapping = await Models.containerMappings().findOne({ projectId });
                if (mapping?.hostPort) {
                  const publicHost = process.env.PUBLIC_HOST || 'localhost';
                  const previewUrl = `http://${publicHost}:${mapping.hostPort}`;
                  const banner =
                    `\r\n\x1b[1;36m┌─ Live Preview ─────────────────────────────┐\x1b[0m\r\n` +
                    `\x1b[1;36m│\x1b[0m  \x1b[1;37m${previewUrl}\x1b[0m\r\n` +
                    `\x1b[1;36m└────────────────────────────────────────────┘\x1b[0m\r\n`;
                  socket.emit('terminal-output', { type: 'stdout', data: banner });
                  socket.to(socket.currentRoom).emit('terminal-output', { type: 'stdout', data: banner });
                }
              } catch (err) {
                log.warn(`Could not emit preview URL: ${err.message}`);
              }
            }
          }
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

      // Sync any filesystem changes from container back to host and refresh file tree
      // This runs asynchronously so it doesn't delay the command response
      (async () => {
        try {
          const diff = await DockerUtils.getContainerDiff(containerId);
          const hasWorkspaceChanges = diff.some(({ path }) => path.startsWith('/workspace'));
          if (hasWorkspaceChanges) {
            const proj = await Models.projects().findOne({ projectId });
            if (proj) {
              const projectDir = fileService.getProjectDir(proj);
              await DockerUtils.syncContainerToHost(containerId, projectDir);
              const tree = await fileService.getFileTree(projectId);
              io.to(socket.currentRoom).emit('file-tree', { projectId, tree, timestamp: new Date() });
              log.debug(`File tree refreshed after terminal command for project ${projectId}`);
            }
          }
        } catch (err) {
          log.warn(`Post-command file tree sync failed: ${err.message}`);
        }
      })();

    } catch (error) {
      log.error(`Execute command error: ${error.message}`);
      socket.emit('error', { message: 'Failed to execute command' });
    }
  });

  /**
   * Handle stdin input — write to the running process's stdin
   * Allows interactive prompts (e.g. git username/password, y/n confirmations)
   */
  socket.on('terminal-stdin', (data) => {
    const input = data?.input;
    if (typeof input !== 'string') return;

    const proc = activeProcesses.get(socket.id);
    if (proc && proc.stdin && !proc.stdin.destroyed) {
      try {
        proc.stdin.write(input);
      } catch (err) {
        log.error(`terminal-stdin write error: ${err.message}`);
      }
    }
  });

  /**
   * Handle Ctrl+C — kill the running process
   */
  socket.on('terminal-kill', () => {
    if (activeProcesses.has(socket.id)) {
      const interrupted = interruptProcess(socket.id, 'SIGINT');

      // If the process ignores Ctrl+C, force kill it shortly after.
      setTimeout(() => {
        if (activeProcesses.has(socket.id)) {
          interruptProcess(socket.id, 'SIGKILL');
        }
      }, 750);

      if (interrupted) {
        socket.emit('terminal-output', { type: 'stderr', data: '^C\n' });
      }
    }
  });

  // Cleanup on disconnect
  socket.on('disconnect', () => {
    if (activeProcesses.has(socket.id)) {
      interruptProcess(socket.id);
      activeProcesses.delete(socket.id);
    }
  });
}

module.exports = { registerTerminalHandlers };
