import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Models } from '../models';
import DockerUtils from '../utils/docker';
import containerService from '../services/containerService';
import fileService from '../services/fileService';
import { socketLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import type { AppServer, AppSocket } from '../types/socket';
import { projectStreamProcesses, DEFAULT_WORKDIR, resolveWorkingDir } from './socketState';

/** Untrusted client payloads. */
interface ExecuteCommandPayload {
  command?: unknown;
}

interface TerminalStdinPayload {
  input?: unknown;
}

// Track running processes per socket so they can be killed on disconnect or new command
const activeProcesses = new Map<string, ChildProcessWithoutNullStreams>(); // socketId -> child_process

// Matches common dev-server "I'm listening" output lines.
// Captures the internal port number so we can map it to the host port.
// Handles: localhost:PORT, 127.0.0.1:PORT, 0.0.0.0:PORT
const SERVER_READY_REGEX = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/i;

function interruptProcess(socketId: string, signal: NodeJS.Signals = 'SIGTERM'): boolean {
  const proc = activeProcesses.get(socketId);
  if (!proc) return false;

  let interrupted = false;

  // For interactive TTY commands, sending ETX behaves like real Ctrl+C.
  if (proc.stdin && !proc.stdin.destroyed) {
    try {
      proc.stdin.write('\x03');
      interrupted = true;
    } catch { /* ignore */ }
  }

  try {
    proc.kill(signal);
    interrupted = true;
  } catch { /* ignore */ }

  return interrupted;
}

/**
 * Register terminal-related socket handlers
 */
export function registerTerminalHandlers(io: AppServer, socket: AppSocket): void {
  /**
   * Start streaming terminal output
   */
  socket.on('start-terminal', async () => {
    try {
      const { projectId } = socket.data;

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
          log.error(`Start terminal failed: ${errorMessage(err)}`);
          return socket.emit('error', { message: 'Container is not running. Please start the container.' });
        }
      }

      // Stop existing stream if any
      projectStreamProcesses.get(projectId)?.kill();

      // Start streaming logs
      const streamProcess = DockerUtils.streamLogs(containerId, (output) => {
        // No room -> nobody to emit to (socket.io's `to(undefined)` matched no sockets either).
        const room = socket.data.currentRoom;
        if (room) io.to(room).emit('terminal-output', output);
      });

      projectStreamProcesses.set(projectId, streamProcess);

      // Send current working directory for prompt
      const cwd = socket.data.terminalCwd || DEFAULT_WORKDIR;
      socket.emit('terminal-started', { message: 'Terminal stream started', cwd });
      socket.emit('terminal-cwd', { cwd });
    } catch (error) {
      log.error(`Start terminal error: ${errorMessage(error)}`);
      socket.emit('error', { message: 'Failed to start terminal' });
    }
  });

  /**
   * Execute command in container with live streaming output
   */
  socket.on('execute-command', async (data: ExecuteCommandPayload | null | undefined) => {
    try {
      const command = data?.command || '';
      // The JS `(data?.command || '').trim()` threw here for non-string commands.
      if (typeof command !== 'string') throw new TypeError('command must be a string');
      const rawCommand = command.trim();
      const { projectId } = socket.data;

      if (!projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const project = await Models.projects().findOne({ projectId });

      if (!project) {
        return socket.emit('error', { message: 'Project not found' });
      }

      // Ensure container is running
      let startedId = project.container?.containerId;
      if (project.container?.status !== 'running' || !startedId) {
        try {
          const details = await containerService.startContainer(projectId);
          startedId = details.containerId;
        } catch (err) {
          log.error(`Execute command start-container failed: ${errorMessage(err)}`);
          return socket.emit('error', { message: 'Container is not running. Please start the container.' });
        }
      }
      const containerId: string = startedId;

      // Maintain a per-socket working directory so commands like "cd" work
      const currentCwd = socket.data.terminalCwd || DEFAULT_WORKDIR;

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

        socket.data.terminalCwd = newCwd;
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
          const room = socket.data.currentRoom;
          if (room) socket.to(room).emit('terminal-output', chunk);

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
                  const bannerRoom = socket.data.currentRoom;
                  if (bannerRoom) socket.to(bannerRoom).emit('terminal-output', { type: 'stdout', data: banner });
                }
              } catch (err) {
                log.warn(`Could not emit preview URL: ${errorMessage(err)}`);
              }
            }
          }
        }
      );

      activeProcesses.set(socket.id, execProc);

      // Wait for process to finish
      const { code } = await done;
      // Only clear our own entry: a newer command may have replaced it while we were awaiting.
      if (activeProcesses.get(socket.id) === execProc) activeProcesses.delete(socket.id);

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
      void (async () => {
        try {
          const diff = await DockerUtils.getContainerDiff(containerId);
          const hasWorkspaceChanges = diff.some(({ path }) => path.startsWith('/workspace'));
          if (hasWorkspaceChanges) {
            const proj = await Models.projects().findOne({ projectId });
            if (proj) {
              const projectDir = fileService.getProjectDir(proj);
              await DockerUtils.syncContainerToHost(containerId, projectDir);
              const tree = await fileService.getFileTree(projectId);
              const room = socket.data.currentRoom;
              if (room) io.to(room).emit('file-tree', { projectId, tree, timestamp: new Date() });
              log.debug(`File tree refreshed after terminal command for project ${projectId}`);
            }
          }
        } catch (err) {
          log.warn(`Post-command file tree sync failed: ${errorMessage(err)}`);
        }
      })();

    } catch (error) {
      log.error(`Execute command error: ${errorMessage(error)}`);
      socket.emit('error', { message: 'Failed to execute command' });
    }
  });

  /**
   * Handle stdin input — write to the running process's stdin
   * Allows interactive prompts (e.g. git username/password, y/n confirmations)
   */
  socket.on('terminal-stdin', (data: TerminalStdinPayload | null | undefined) => {
    const input = data?.input;
    if (typeof input !== 'string') return;

    const proc = activeProcesses.get(socket.id);
    if (proc && proc.stdin && !proc.stdin.destroyed) {
      try {
        proc.stdin.write(input);
      } catch (err) {
        log.error(`terminal-stdin write error: ${errorMessage(err)}`);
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
