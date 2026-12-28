import { spawn, spawnSync, execSync } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import containerConfig from '../config/containerConfig';
// Static import is safe despite the models <-> docker dependency chain: Models
// is only dereferenced at call time (the JS original used a lazy require()).
import { Models } from '../models';
import { errorMessage } from './errors';
import { dockerLogger as log } from './logger';

export type RestartPolicy = 'no' | 'unless-stopped' | 'always' | 'on-failure';

export interface BuildImageResult {
  imageName: string;
  stdout: string;
}

export interface RunContainerResult {
  containerId: string;
  containerName: string;
}

/** Result of a buffered `docker exec`. `code` is null if the process was killed by a signal. */
export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface StreamChunk {
  type: 'stdout' | 'stderr';
  data: string;
}

export type StreamCallback = (chunk: StreamChunk) => void;

export interface StreamExecHandle {
  process: ChildProcessWithoutNullStreams;
  done: Promise<{ code: number | null }>;
}

export interface PoolContainerDetails {
  containerId: string;
  containerName: string;
  type: string;
  hostPort: number;
  internalPorts: number[];
  imageName: string;
}

/** One line of `docker diff`: A=added, C=changed, D=deleted. */
export interface ContainerDiffEntry {
  action: string;
  path: string;
}

/** Human-readable strings from `docker stats --format`. */
export interface ContainerStats {
  cpu: string;
  memory: string;
  netIO: string;
  blockIO: string;
}

export interface ContainerMetrics {
  cpuPercentage: number;
  memoryUsage: string;
  memoryPercentage: number;
  networkIO: string;
  blockIO: string;
  pids: number;
}

export interface ContainerHealth {
  containerId: string;
  status: string | null;
  isHealthy: boolean;
  isResponsive: boolean;
  metrics: ContainerMetrics | null;
}

/** Port mappings { hostPort: containerPort }. */
export type ContainerPortMap = Record<number, number>;

/** One line of `docker ps --format '{{json .}}'`. */
export interface DockerPsEntry {
  ID?: string;
  Id?: string;
  Names?: string;
  Image?: string;
  Command?: string;
  CreatedAt?: string;
  RunningFor?: string;
  Ports?: string;
  State?: string;
  Status?: string;
  Size?: string;
  Labels?: string;
  Mounts?: string;
  Networks?: string;
  LocalVolumes?: string;
}

/** `docker stats --no-stream --format '{{json .}}'`. */
interface DockerStatsJson {
  CPUPerc?: string;
  MemUsage?: string;
  MemPerc?: string;
  NetIO?: string;
  BlockIO?: string;
  PIDs?: string;
}

export class DockerUtils {
  /**
   * Build a custom Docker image for a project
   */
  static async buildImage(projectDir: string, projectId: string, type: string): Promise<BuildImageResult> {
    return new Promise((resolve, reject) => {
      const imageName = `proj-${projectId}-${type}`;

      log.info(`Building Docker image: ${imageName}`);

      const buildProcess = spawn('docker', [
        'build',
        '-t', imageName,
        '-f', path.join(projectDir, 'Dockerfile'),
        projectDir
      ]);

      let stdout = '';
      let stderr = '';

      buildProcess.stdout.on('data', (data: Buffer) => {
        stdout += data.toString();
        log.debug(`Build: ${data.toString().trim()}`);
      });

      buildProcess.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
        log.error(`Build Error: ${data.toString().trim()}`);
      });

      // Without an 'error' listener a failed spawn (docker missing, EMFILE/EAGAIN) is an uncaught exception.
      buildProcess.on('error', (error) => reject(new Error(`Build failed: ${error.message}`)));

      buildProcess.on('close', (code) => {
        if (code === 0) {
          resolve({ imageName, stdout });
        } else {
          reject(new Error(`Build failed with code ${code}: ${stderr}`));
        }
      });
    });
  }

  /**
   * Run a Docker container
   */
  static async runContainer(
    imageName: string,
    projectId: string,
    projectDir: string,
    port = 3000,
  ): Promise<RunContainerResult> {
    return new Promise((resolve, reject) => {
      const containerName = `proj-${projectId}`;

      const runProcess = spawn('docker', [
        'run',
        '-d',
        '--name', containerName,
        '-v', `${projectDir}:/app`,
        '-w', '/app',
        '-p', `${port}:${port}`,
        '--network', process.env.DOCKER_NETWORK || 'bridge',
        imageName,
        'tail', '-f', '/dev/null' // Keep container running
      ]);

      let containerId = '';
      let stderr = '';

      runProcess.stdout.on('data', (data: Buffer) => {
        containerId += data.toString().trim();
      });

      runProcess.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      // Without an 'error' listener a failed spawn (docker missing, EMFILE/EAGAIN) is an uncaught exception.
      runProcess.on('error', (error) => reject(new Error(`Container start failed: ${error.message}`)));

      runProcess.on('close', (code) => {
        if (code === 0 && containerId) {
          resolve({ containerId, containerName });
        } else {
          reject(new Error(`Container start failed: ${stderr}`));
        }
      });
    });
  }

  /**
   * Pause a container
   */
  static async pauseContainer(containerId: string): Promise<void> {
    const pauseProcess = spawnSync('docker', ['pause', containerId]);

    if (pauseProcess.status === 0) {
      log.debug(`Container ${containerId} paused`);
    } else {
      throw new Error(`Failed to pause container: ${pauseProcess.stderr.toString()}`);
    }
  }

  /**
   * Unpause a container
   */
  static async unpauseContainer(containerId: string): Promise<void> {
    const unpauseProcess = spawnSync('docker', ['unpause', containerId]);

    if (unpauseProcess.status === 0) {
      log.debug(`Container ${containerId} unpaused`);
    } else {
      throw new Error(`Failed to unpause container: ${unpauseProcess.stderr.toString()}`);
    }
  }

  /**
   * Start a stopped container
   */
  static async startContainer(containerId: string): Promise<void> {
    const startProcess = spawnSync('docker', ['start', containerId]);

    if (startProcess.status === 0) {
      log.debug(`Container ${containerId} started`);
    } else {
      throw new Error(`Failed to start container: ${startProcess.stderr.toString()}`);
    }
  }

  /**
   * Stop a container
   */
  static async stopContainer(containerId: string): Promise<void> {
    const stopProcess = spawnSync('docker', ['stop', containerId]);

    if (stopProcess.status === 0) {
      log.debug(`Container ${containerId} stopped`);
    } else {
      throw new Error(`Failed to stop container: ${stopProcess.stderr.toString()}`);
    }
  }

  /**
   * Update container restart policy
   */
  static async setRestartPolicy(containerId: string, policy: RestartPolicy = 'no'): Promise<void> {
    const updateProcess = spawnSync('docker', ['update', '--restart', policy, containerId]);

    if (updateProcess.status === 0) {
      log.debug(`Container ${containerId} restart policy set to ${policy}`);
    } else {
      throw new Error(`Failed to update restart policy: ${updateProcess.stderr.toString()}`);
    }
  }

  /**
   * Run an argv-form command inside a container without invoking a shell.
   * Use this whenever the arguments come from untrusted data (filenames,
   * user paths, etc.) — avoids the injection sinks called out in AUDIT-009.
   *
   * Example: <code>execArgvInContainer(id, ['mkdir', '-p', userPath])</code>
   *
   * @param argv The full argv to run inside the container.
   */
  static async execArgvInContainer(containerId: string, argv: string[]): Promise<ExecResult> {
    return new Promise((resolve) => {
      const execProcess = spawn('docker', ['exec', containerId, ...argv]);
      let stdout = '';
      let stderr = '';
      execProcess.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
      execProcess.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
      // Spawn failure: keep the never-rejects contract, report as a failed exec.
      execProcess.on('error', (error) => resolve({ code: null, stdout, stderr: error.message }));
      execProcess.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  }

  /**
   * Execute command in container (buffered — waits for completion)
   */
  static async execInContainer(containerId: string, command: string): Promise<ExecResult> {
    return new Promise((resolve) => {
      const execProcess = spawn('docker', [
        'exec',
        containerId,
        'sh',
        '-c',
        command
      ]);

      let stdout = '';
      let stderr = '';

      execProcess.stdout.on('data', (data: Buffer) => {
        stdout += data.toString();
      });

      execProcess.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      // Spawn failure: keep the never-rejects contract, report as a failed exec.
      execProcess.on('error', (error) => resolve({ code: null, stdout, stderr: error.message }));

      execProcess.on('close', (code) => {
        resolve({ code, stdout, stderr });
      });
    });
  }

  /**
   * Execute command in container with live streaming output.
   * Runs the command inside `script -qfec` WITHIN the container so that
   * a real pseudo-TTY is allocated where the process runs. This is required
   * for interactive programs (git credential prompts, y/n, etc.) that read
   * from /dev/tty rather than stdin.
   * @param command Shell command to run
   * @param onData Called with { type: 'stdout'|'stderr', data: string } for each chunk
   */
  static streamExecInContainer(containerId: string, command: string, onData: StreamCallback): StreamExecHandle {
    // `docker exec -i` keeps stdin open so we can pipe input.
    // `script -qfec <cmd> /dev/null` inside the container allocates a real
    // PTY so programs that read /dev/tty (like git) work correctly.
    //   -q  quiet (suppress "Script started/done" banners)
    //   -f  flush after each write (real-time streaming)
    //   -e  return the child's exit code
    //   -c  run the following command string
    const execProcess = spawn('docker', [
      'exec', '-i',
      containerId,
      'script', '-qfec',
      command,
      '/dev/null'
    ]);

    execProcess.stdout.on('data', (data: Buffer) => {
      // PTY converts \n → \r\n; normalize back for the web terminal.
      // Also strip bracketed-paste-mode toggles (\x1b[?2004h/l) and
      // character-set designations (\x1b(B etc.) that `script` injects and
      // have no meaning in a web terminal — they show as garbage otherwise.
      const text = data.toString()
        .replace(/\r\n/g, '\n')
        .replace(/\x1b\[\?2004[hl]/g, '')   // bracketed paste mode
        .replace(/\x1b[()][A-Za-z0-9]/g, ''); // charset designation (e.g. ESC ( B)
      if (text) {
        onData({ type: 'stdout', data: text });
      }
    });

    execProcess.stderr.on('data', (data: Buffer) => {
      onData({ type: 'stderr', data: data.toString() });
    });

    const done = new Promise<{ code: number | null }>((resolve) => {
      // Spawn failure: surface it on the stream and finish with a non-zero (null) code.
      execProcess.on('error', (error) => {
        onData({ type: 'stderr', data: error.message });
        resolve({ code: null });
      });
      execProcess.on('close', (code) => {
        resolve({ code });
      });
    });

    return { process: execProcess, done };
  }

  /**
   * Stream container logs
   */
  static streamLogs(containerId: string, callback: StreamCallback): ChildProcessWithoutNullStreams {
    const logsProcess = spawn('docker', ['logs', '-f', containerId]);

    logsProcess.stdout.on('data', (data: Buffer) => {
      callback({ type: 'stdout', data: data.toString() });
    });

    logsProcess.stderr.on('data', (data: Buffer) => {
      callback({ type: 'stderr', data: data.toString() });
    });

    // Spawn failure: surface it on the stream instead of crashing the server.
    logsProcess.on('error', (error) => {
      callback({ type: 'stderr', data: error.message });
    });

    return logsProcess; // Return process so it can be killed later
  }

  /**
   * Check if container exists
   */
  static async containerExists(containerId: string): Promise<boolean> {
    const result = spawnSync('docker', ['inspect', containerId]);
    return result.status === 0;
  }

  /**
   * Get container status
   */
  static async getContainerStatus(containerId: string): Promise<string | null> {
    const result = spawnSync('docker', [
      'inspect',
      '--format', '{{.State.Status}}',
      containerId
    ]);

    if (result.status === 0) {
      return result.stdout.toString().trim();
    }
    return null;
  }

  /**
   * Get container ID by name
   * @returns Container ID or null if not found
   */
  static async getContainerIdByName(containerName: string): Promise<string | null> {
    const result = spawnSync('docker', [
      'ps', '-a',
      '--filter', `name=^/${containerName}$`,
      '--format', '{{.ID}}'
    ]);

    if (result.status === 0) {
      const id = result.stdout.toString().trim();
      return id || null;
    }
    return null;
  }

  /**
   * Remove container
   */
  static async removeContainer(containerId: string, force = false): Promise<true> {
    const args = ['rm'];
    if (force) args.push('-f');
    args.push(containerId);

    const result = spawnSync('docker', args);
    if (result.status !== 0) {
      const stderr = result.stderr ? result.stderr.toString().trim() : '';
      throw new Error(`docker rm failed for ${containerId}: ${stderr || 'unknown error'}`);
    }
    return true;
  }

  // ============================================
  // CONTAINER POOL MANAGEMENT METHODS
  // ============================================

  /**
   * Create a pool container for a specific type
   * @param type Container type (python|nextjs|nodejs)
   * @param containerName Unique container name
   * @param hostPort Host port to bind
   */
  static async createPoolContainer(type: string, containerName: string, hostPort: number): Promise<PoolContainerDetails> {
    return new Promise((resolve, reject) => {
      const config = containerConfig.getConfig(type);
      const imageName = containerConfig.getImage(type);
      const internalPort = config.exposedPorts[0];

      const args = [
        'run',
        '-d',
        '--name', containerName,
        '-w', config.workDir,
        '-p', `${hostPort}:${internalPort}`,
        '--network', containerConfig.network.networkName,
        '--memory', containerConfig.resourceLimits.memory,
        '--cpus', containerConfig.resourceLimits.cpus,
        '--restart', 'unless-stopped'
      ];

      // Add environment variables
      if (config.environment) {
        Object.entries(config.environment).forEach(([key, value]) => {
          args.push('-e', `${key}=${value}`);
        });
      }

      // Add the image and keep-alive command
      args.push(imageName);
      args.push('tail', '-f', '/dev/null');

      log.debug(`Creating pool container: ${containerName} (${type})`);

      const runProcess = spawn('docker', args);

      let containerId = '';
      let stderr = '';

      runProcess.stdout.on('data', (data: Buffer) => {
        containerId += data.toString().trim();
      });

      runProcess.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      // Without an 'error' listener a failed spawn (docker missing, EMFILE/EAGAIN) is an uncaught exception.
      runProcess.on('error', (error) => reject(new Error(`Failed to create pool container: ${error.message}`)));

      runProcess.on('close', (code) => {
        if (code === 0 && containerId) {
          log.info(`Pool container created: ${containerName} (ID: ${containerId.substring(0, 12)})`);
          resolve({
            containerId: containerId.substring(0, 12),
            containerName,
            type,
            hostPort,
            internalPorts: config.exposedPorts,
            imageName
          });
        } else {
          reject(new Error(`Failed to create pool container: ${stderr}`));
        }
      });
    });
  }

  /**
   * Assign a container to a project by mounting the project directory
   * @param projectPath Host path to project directory
   */
  static async assignContainerToProject(containerId: string, projectPath: string): Promise<void> {
    // For bind mounts, we need to use docker cp or recreate with volume
    // Since container is already running, we'll copy files and set up workspace
    try {
      // Ensure project directory exists
      await fs.mkdir(projectPath, { recursive: true });

      // Copy project files to container workspace
      const copyProcess = spawnSync('docker', [
        'cp',
        `${projectPath}/.`,
        `${containerId}:/workspace/`
      ]);

      if (copyProcess.status !== 0) {
        log.warn(`Copy to container warning: ${copyProcess.stderr?.toString()}`);
      }

      log.debug(`Container ${containerId} assigned to project at ${projectPath}`);
    } catch (error) {
      throw new Error(`Failed to assign container to project: ${errorMessage(error)}`);
    }
  }

  /**
   * Sync files from container back to host project directory
   * @param projectPath Host path to project directory
   */
  static async syncContainerToHost(containerId: string, projectPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const copyProcess = spawn('docker', [
        'cp',
        `${containerId}:/workspace/.`,
        projectPath
      ]);

      let stderr = '';
      copyProcess.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });

      copyProcess.on('close', (code) => {
        // AUDIT-040: previously resolved on every close regardless of exit
        // code, which silently let stale local files appear in the file tree.
        // Tolerate "No such container" (target may have been removed) but
        // surface every other failure to the caller.
        if (code === 0) {
          log.debug(`Container ${containerId} synced to ${projectPath}`);
          return resolve();
        }
        if (stderr.includes('No such container')) {
          log.debug(`syncContainerToHost: container ${containerId} gone — treating as success`);
          return resolve();
        }
        return reject(new Error(`docker cp failed (code ${code}): ${stderr.trim() || 'no stderr'}`));
      });

      copyProcess.on('error', (error) => {
        reject(new Error(`Failed to sync container to host: ${error.message}`));
      });
    });
  }

  /**
   * Get list of filesystem changes in a container since it started
   * @returns Array of changes (A=added, C=changed, D=deleted)
   */
  static async getContainerDiff(containerId: string): Promise<ContainerDiffEntry[]> {
    const result = spawnSync('docker', ['diff', containerId]);
    if (result.status !== 0 || !result.stdout) {
      return [];
    }
    const lines = result.stdout.toString().trim().split('\n').filter(Boolean);
    return lines.map((line) => ({
      action: line.charAt(0),     // 'A', 'C', or 'D'
      path: line.slice(2).trim()  // e.g. '/workspace/newfolder'
    }));
  }

  /**
   * Sync a single file from host to container workspace
   * @param filename Relative file path within the project
   */
  static async syncFileToContainer(
    containerId: string,
    projectId: string,
    teamId: string | null | undefined,
    filename: string,
  ): Promise<void> {
    try {
      // Get project to find the correct filesystem path
      const project = await Models.projects().findOne({ projectId });

      // Determine the project directory path
      const projectsDir = process.env.PROJECTS_DIR || process.env.PROJECTS_BASE_PATH || path.join(process.cwd(), 'projects');
      let projectDir: string;

      // Use project.teamId from DB if teamId param not provided
      const effectiveTeamId = teamId || project?.teamId;

      if (project?.filesystem?.projectPath) {
        projectDir = project.filesystem.projectPath;
      } else if (effectiveTeamId) {
        projectDir = path.join(projectsDir, effectiveTeamId, projectId);
      } else {
        projectDir = path.join(projectsDir, projectId);
      }

      // Normalize and sanitize the filename to avoid leading slashes or path traversal
      const normalizedPath = path
        .normalize(filename)
        .replace(/^(\.\.([\\/]|$))+/, '') // drop .. segments
        .replace(/^[/\\]+/, ''); // drop leading slashes so path.join works

      const hostFilePath = path.join(projectDir, normalizedPath);
      const containerPath = `/workspace/${normalizedPath}`;

      // Create parent directory in container if needed.
      // Argv form — no shell, no metacharacter interpretation (AUDIT-009).
      const containerDir = path.dirname(containerPath);
      if (containerDir !== '/workspace') {
        await this.execArgvInContainer(containerId, ['mkdir', '-p', containerDir]);
      }

      // Copy file to container
      const copyProcess = spawnSync('docker', [
        'cp',
        hostFilePath,
        `${containerId}:${containerPath}`
      ]);

      if (copyProcess.status !== 0) {
        const stderr = copyProcess.stderr?.toString();
        if (stderr) {
          log.warn(`Sync file to container warning: ${stderr}`);
        }
      }

      log.debug(`File ${filename} synced to container ${containerId}`);
    } catch (error) {
      throw new Error(`Failed to sync file to container: ${errorMessage(error)}`);
    }
  }

  /**
   * Reset container workspace (clean for reuse)
   */
  static async resetContainer(containerId: string): Promise<void> {
    try {
      // Clear workspace directory
      await this.execInContainer(containerId, 'rm -rf /workspace/* /workspace/.*  2>/dev/null || true');

      log.debug(`Container ${containerId} workspace reset`);
    } catch (error) {
      throw new Error(`Failed to reset container: ${errorMessage(error)}`);
    }
  }

  /**
   * Recycle a container (stop, reset, and return to pool)
   */
  static async recycleContainer(containerId: string): Promise<void> {
    try {
      // Ensure container is running
      const status = await this.getContainerStatus(containerId);

      if (status === 'paused') {
        await this.unpauseContainer(containerId);
      } else if (status === 'exited' || status === 'stopped') {
        await this.startContainer(containerId);
      }

      // Reset workspace
      await this.resetContainer(containerId);

      log.debug(`Container ${containerId} recycled successfully`);
    } catch (error) {
      throw new Error(`Failed to recycle container: ${errorMessage(error)}`);
    }
  }

  /**
   * Get container stats (cpu %, mem usage/limit, net/block IO) in human-readable strings
   */
  static async getContainerStats(containerId: string): Promise<ContainerStats | null> {
    return new Promise((resolve, reject) => {
      const format = '{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}|{{.BlockIO}}';
      const statsProcess = spawn('docker', [
        'stats',
        '--no-stream',
        '--format', format,
        containerId
      ]);

      let stdout = '';
      let stderr = '';

      statsProcess.stdout.on('data', (data: Buffer) => {
        stdout += data.toString();
      });

      statsProcess.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      // Without an 'error' listener a failed spawn (docker missing, EMFILE/EAGAIN) is an uncaught exception.
      statsProcess.on('error', (error) => reject(new Error(`docker stats failed: ${error.message}`)));

      statsProcess.on('close', (code) => {
        if (code !== 0) {
          return reject(new Error(stderr.trim() || `docker stats failed with code ${code}`));
        }

        const line = stdout.trim();
        if (!line) {
          return resolve(null);
        }

        const [cpu, memory, netIO, blockIO] = line.split('|') as [string, string, string, string];
        resolve({ cpu, memory, netIO, blockIO });
      });
    });
  }

  /**
   * Release a container from a project (prepare for recycling)
   * @param projectPath Host path to sync before release
   */
  static async releaseContainer(containerId: string, projectPath?: string | null): Promise<void> {
    try {
      // Sync files back to host
      if (projectPath) {
        await this.syncContainerToHost(containerId, projectPath);
      }

      // Pause the container
      const status = await this.getContainerStatus(containerId);
      if (status === 'running') {
        await this.pauseContainer(containerId);
      }

      log.debug(`Container ${containerId} released`);
    } catch (error) {
      throw new Error(`Failed to release container: ${errorMessage(error)}`);
    }
  }

  // ============================================
  // PORT MANAGEMENT METHODS
  // ============================================

  /**
   * Find an available port on the host
   * @param startPort Starting port to search from
   */
  static async findAvailablePort(startPort: number | null = null): Promise<number> {
    const start: number = startPort || containerConfig.portAllocation.startPort;
    const end: number = containerConfig.portAllocation.endPort;
    const reserved: number[] = containerConfig.portAllocation.reservedPorts;

    // Get currently used ports
    const usedPorts = await this.getUsedPorts();

    for (let port = start; port <= end; port++) {
      if (!usedPorts.includes(port) && !reserved.includes(port)) {
        // Double-check port is available
        if (await this.isPortAvailable(port)) {
          return port;
        }
      }
    }

    throw new Error(`No available ports in range ${start}-${end}`);
  }

  /**
   * Get all ports currently used by Docker containers
   */
  static async getUsedPorts(): Promise<number[]> {
    const result = spawnSync('docker', [
      'ps',
      '--format', '{{.Ports}}'
    ]);

    if (result.status !== 0) {
      return [];
    }

    const output = result.stdout.toString();
    const ports: number[] = [];

    // Parse port mappings like "0.0.0.0:10001->3000/tcp"
    for (const match of output.matchAll(/(\d+)->(\d+)/g)) {
      ports.push(parseInt(match[1] ?? ''));
    }

    return ports;
  }

  /**
   * Check if a port is available on the host
   */
  static async isPortAvailable(port: number): Promise<boolean> {
    try {
      const result = execSync(`lsof -i:${port} || true`, { encoding: 'utf8' });
      return result.trim() === '';
    } catch {
      return true;
    }
  }

  /**
   * Get port mappings for a container
   * @returns Port mappings { hostPort: containerPort }
   */
  static async getContainerPorts(containerId: string): Promise<ContainerPortMap> {
    const result = spawnSync('docker', [
      'port',
      containerId
    ]);

    if (result.status !== 0) {
      return {};
    }

    const output = result.stdout.toString();
    const ports: ContainerPortMap = {};

    // Parse output like "3000/tcp -> 0.0.0.0:10001"
    const lines = output.trim().split('\n');
    lines.forEach((line) => {
      const match = line.match(/(\d+)\/\w+\s+->\s+[\d.]+:(\d+)/);
      if (match?.[1] && match[2]) {
        ports[parseInt(match[2])] = parseInt(match[1]);
      }
    });

    return ports;
  }

  // ============================================
  // CONTAINER METRICS & HEALTH METHODS
  // ============================================

  /**
   * Get container resource metrics (CPU, memory)
   */
  static async getContainerMetrics(containerId: string): Promise<ContainerMetrics | null> {
    const result = spawnSync('docker', [
      'stats',
      '--no-stream',
      '--format', '{{json .}}',
      containerId
    ]);

    if (result.status !== 0) {
      return null;
    }

    try {
      const metrics = JSON.parse(result.stdout.toString()) as DockerStatsJson;
      return {
        cpuPercentage: parseFloat(metrics.CPUPerc?.replace('%', '') || '0'),
        memoryUsage: metrics.MemUsage || '0B / 0B',
        memoryPercentage: parseFloat(metrics.MemPerc?.replace('%', '') || '0'),
        networkIO: metrics.NetIO || '0B / 0B',
        blockIO: metrics.BlockIO || '0B / 0B',
        pids: parseInt(metrics.PIDs || '0')
      };
    } catch {
      return null;
    }
  }

  /**
   * Check container health status
   */
  static async checkContainerHealth(containerId: string): Promise<ContainerHealth> {
    const status = await this.getContainerStatus(containerId);
    const metrics = await this.getContainerMetrics(containerId);

    const health: ContainerHealth = {
      containerId,
      status,
      isHealthy: status === 'running',
      isResponsive: false,
      metrics
    };

    // Check if container is responsive by running a simple command
    if (status === 'running') {
      try {
        const result = await this.execInContainer(containerId, 'echo "health"');
        health.isResponsive = result.code === 0 && result.stdout.trim() === 'health';
      } catch {
        health.isResponsive = false;
      }
    }

    return health;
  }

  /**
   * Warmup a container by pre-loading common operations
   * @param type Container type (python|nextjs|nodejs)
   */
  static async warmupContainer(containerId: string, type: string): Promise<void> {
    const warmupCommands: Record<string, string[] | undefined> = {
      python: [
        'python -c "import flask; import fastapi; print(\'OK\')"'
      ],
      nextjs: [
        'node -e "console.log(\'OK\')"'
      ],
      nodejs: [
        'node -e "console.log(\'OK\')"'
      ]
    };

    const commands = warmupCommands[type] || [];

    for (const cmd of commands) {
      try {
        await this.execInContainer(containerId, cmd);
      } catch (error) {
        log.warn(`Warmup command failed: ${cmd} - ${errorMessage(error)}`);
      }
    }

    log.debug(`Container ${containerId} warmed up (${type})`);
  }

  // ============================================
  // UTILITY METHODS
  // ============================================

  /**
   * List all containers matching a name pattern
   */
  static async listContainers(namePattern = ''): Promise<DockerPsEntry[]> {
    const args = [
      'ps',
      '-a',
      '--format', '{{json .}}'
    ];

    if (namePattern) {
      args.push('--filter', `name=${namePattern}`);
    }

    const result = spawnSync('docker', args);

    if (result.status !== 0) {
      return [];
    }

    const output = result.stdout.toString().trim();
    if (!output) {
      return [];
    }

    return output.split('\n').map((line): DockerPsEntry | null => {
      try {
        return JSON.parse(line) as DockerPsEntry | null;
      } catch {
        return null;
      }
    }).filter((c): c is DockerPsEntry => Boolean(c));
  }

  /**
   * Check if Docker is available and running
   */
  static async isDockerAvailable(): Promise<boolean> {
    const result = spawnSync('docker', ['info']);
    return result.status === 0;
  }

  /**
   * Create Docker network if it doesn't exist
   */
  static async ensureNetworkExists(networkName: string | null = null): Promise<void> {
    const network: string = networkName || containerConfig.network.networkName;

    // Check if network exists
    const inspectResult = spawnSync('docker', ['network', 'inspect', network]);

    if (inspectResult.status === 0) {
      return; // Network exists
    }

    // Create network
    const createResult = spawnSync('docker', [
      'network', 'create',
      '--driver', 'bridge',
      network
    ]);

    if (createResult.status === 0) {
      log.info(`Docker network created: ${network}`);
    } else {
      throw new Error(`Failed to create network: ${createResult.stderr?.toString()}`);
    }
  }

  /**
   * Pull a Docker image if not present locally
   * @param imageName Image name with tag
   */
  static async ensureImageExists(imageName: string): Promise<void> {
    return new Promise((resolve, reject) => {
      // Check if image exists
      const inspectResult = spawnSync('docker', ['image', 'inspect', imageName]);

      if (inspectResult.status === 0) {
        resolve(); // Image exists
        return;
      }

      // Pull image
      log.info(`Pulling Docker image: ${imageName}`);
      const pullProcess = spawn('docker', ['pull', imageName]);

      let stderr = '';

      pullProcess.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      // Without an 'error' listener a failed spawn (docker missing, EMFILE/EAGAIN) is an uncaught exception.
      pullProcess.on('error', (error) => reject(new Error(`Failed to pull image ${imageName}: ${error.message}`)));

      pullProcess.on('close', (code) => {
        if (code === 0) {
          log.info(`Image pulled: ${imageName}`);
          resolve();
        } else {
          reject(new Error(`Failed to pull image ${imageName}: ${stderr}`));
        }
      });
    });
  }
}

export default DockerUtils;
