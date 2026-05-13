const { spawn, spawnSync, execSync } = require('child_process');
const fs = require('fs').promises;
const path = require('path');
const containerConfig = require('../config/containerConfig');
const { dockerLogger: log } = require('./logger');

class DockerUtils {
  /**
   * Build a custom Docker image for a project
   */
  static async buildImage(projectDir, projectId, type) {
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

      buildProcess.stdout.on('data', (data) => {
        stdout += data.toString();
        log.debug(`Build: ${data.toString().trim()}`);
      });

      buildProcess.stderr.on('data', (data) => {
        stderr += data.toString();
        log.error(`Build Error: ${data.toString().trim()}`);
      });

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
  static async runContainer(imageName, projectId, projectDir, port = 3000) {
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

      runProcess.stdout.on('data', (data) => {
        containerId += data.toString().trim();
      });

      runProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });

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
  static async pauseContainer(containerId) {
    return new Promise((resolve, reject) => {
      const pauseProcess = spawnSync('docker', ['pause', containerId]);
      
      if (pauseProcess.status === 0) {
        log.debug(`Container ${containerId} paused`);
        resolve();
      } else {
        reject(new Error(`Failed to pause container: ${pauseProcess.stderr.toString()}`));
      }
    });
  }

  /**
   * Unpause a container
   */
  static async unpauseContainer(containerId) {
    return new Promise((resolve, reject) => {
      const unpauseProcess = spawnSync('docker', ['unpause', containerId]);
      
      if (unpauseProcess.status === 0) {
        log.debug(`Container ${containerId} unpaused`);
        resolve();
      } else {
        reject(new Error(`Failed to unpause container: ${unpauseProcess.stderr.toString()}`));
      }
    });
  }

  /**
   * Start a stopped container
   */
  static async startContainer(containerId) {
    return new Promise((resolve, reject) => {
      const startProcess = spawnSync('docker', ['start', containerId]);
      
      if (startProcess.status === 0) {
        log.debug(`Container ${containerId} started`);
        resolve();
      } else {
        reject(new Error(`Failed to start container: ${startProcess.stderr.toString()}`));
      }
    });
  }

  /**
   * Stop a container
   */
  static async stopContainer(containerId) {
    return new Promise((resolve, reject) => {
      const stopProcess = spawnSync('docker', ['stop', containerId]);
      
      if (stopProcess.status === 0) {
        log.debug(`Container ${containerId} stopped`);
        resolve();
      } else {
        reject(new Error(`Failed to stop container: ${stopProcess.stderr.toString()}`));
      }
    });
  }

  /**
   * Update container restart policy
   * @param {string} containerId
   * @param {'no'|'unless-stopped'|'always'|'on-failure'} policy
   */
  static async setRestartPolicy(containerId, policy = 'no') {
    return new Promise((resolve, reject) => {
      const updateProcess = spawnSync('docker', ['update', '--restart', policy, containerId]);

      if (updateProcess.status === 0) {
        log.debug(`Container ${containerId} restart policy set to ${policy}`);
        resolve();
      } else {
        reject(new Error(`Failed to update restart policy: ${updateProcess.stderr.toString()}`));
      }
    });
  }

  /**
   * Run an argv-form command inside a container without invoking a shell.
   * Use this whenever the arguments come from untrusted data (filenames,
   * user paths, etc.) — avoids the injection sinks called out in AUDIT-009.
   *
   * Example: <code>execArgvInContainer(id, ['mkdir', '-p', userPath])</code>
   *
   * @param {string} containerId
   * @param {string[]} argv      The full argv to run inside the container.
   * @returns {Promise<{code:number, stdout:string, stderr:string}>}
   */
  static async execArgvInContainer(containerId, argv) {
    return new Promise((resolve) => {
      const execProcess = spawn('docker', ['exec', containerId, ...argv]);
      let stdout = '';
      let stderr = '';
      execProcess.stdout.on('data', (d) => { stdout += d.toString(); });
      execProcess.stderr.on('data', (d) => { stderr += d.toString(); });
      execProcess.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  }

  /**
   * Execute command in container (buffered — waits for completion)
   */
  static async execInContainer(containerId, command) {
    return new Promise((resolve, reject) => {
      const execProcess = spawn('docker', [
        'exec',
        containerId,
        'sh',
        '-c',
        command
      ]);

      let stdout = '';
      let stderr = '';

      execProcess.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      execProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });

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
   * @param {string} containerId
   * @param {string} command - Shell command to run
   * @param {Function} onData - Called with { type: 'stdout'|'stderr', data: string } for each chunk
   * @returns {{ process: ChildProcess, done: Promise<{code: number}> }}
   */
  static streamExecInContainer(containerId, command, onData) {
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

    execProcess.stdout.on('data', (data) => {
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

    execProcess.stderr.on('data', (data) => {
      onData({ type: 'stderr', data: data.toString() });
    });

    const done = new Promise((resolve) => {
      execProcess.on('close', (code) => {
        resolve({ code });
      });
    });

    return { process: execProcess, done };
  }

  /**
   * Stream container logs
   */
  static streamLogs(containerId, callback) {
    const logsProcess = spawn('docker', ['logs', '-f', containerId]);

    logsProcess.stdout.on('data', (data) => {
      callback({ type: 'stdout', data: data.toString() });
    });

    logsProcess.stderr.on('data', (data) => {
      callback({ type: 'stderr', data: data.toString() });
    });

    return logsProcess; // Return process so it can be killed later
  }

  /**
   * Check if container exists
   */
  static async containerExists(containerId) {
    const result = spawnSync('docker', ['inspect', containerId]);
    return result.status === 0;
  }

  /**
   * Get container status
   */
  static async getContainerStatus(containerId) {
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
   * @param {string} containerName - Container name to look up
   * @returns {Promise<string|null>} Container ID or null if not found
   */
  static async getContainerIdByName(containerName) {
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
  static async removeContainer(containerId, force = false) {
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
   * @param {string} type - Container type (python|nextjs|nodejs)
   * @param {string} containerName - Unique container name
   * @param {number} hostPort - Host port to bind
   * @returns {Promise<Object>} Container details
   */
  static async createPoolContainer(type, containerName, hostPort) {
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

      runProcess.stdout.on('data', (data) => {
        containerId += data.toString().trim();
      });

      runProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });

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
   * @param {string} containerId - Container ID
   * @param {string} projectPath - Host path to project directory
   * @returns {Promise<void>}
   */
  static async assignContainerToProject(containerId, projectPath) {
    // For bind mounts, we need to use docker cp or recreate with volume
    // Since container is already running, we'll copy files and set up workspace
    return new Promise(async (resolve, reject) => {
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
        resolve();
      } catch (error) {
        reject(new Error(`Failed to assign container to project: ${error.message}`));
      }
    });
  }

  /**
   * Sync files from container back to host project directory
   * @param {string} containerId - Container ID
   * @param {string} projectPath - Host path to project directory
   * @returns {Promise<void>}
   */
  static async syncContainerToHost(containerId, projectPath) {
    return new Promise((resolve, reject) => {
      const copyProcess = spawn('docker', [
        'cp',
        `${containerId}:/workspace/.`,
        projectPath
      ]);

      let stderr = '';
      copyProcess.stderr.on('data', (data) => { stderr += data.toString(); });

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
   * @param {string} containerId - Container ID
   * @returns {Promise<Array<{action: string, path: string}>>} Array of changes (A=added, C=changed, D=deleted)
   */
  static async getContainerDiff(containerId) {
    return new Promise((resolve) => {
      const result = spawnSync('docker', ['diff', containerId]);
      if (result.status !== 0 || !result.stdout) {
        resolve([]);
        return;
      }
      const lines = result.stdout.toString().trim().split('\n').filter(Boolean);
      resolve(lines.map(line => ({
        action: line[0],       // 'A', 'C', or 'D'
        path: line.slice(2).trim()  // e.g. '/workspace/newfolder'
      })));
    });
  }

  /**
   * Sync a single file from host to container workspace
   * @param {string} containerId - Container ID
   * @param {string} projectId - Project ID
   * @param {string} teamId - Team ID  
   * @param {string} filename - Relative file path within the project
   * @returns {Promise<void>}
   */
  static async syncFileToContainer(containerId, projectId, teamId, filename) {
    return new Promise(async (resolve, reject) => {
      try {
        // Import Models dynamically to avoid circular dependency
        const { Models } = require('../models');
        
        // Get project to find the correct filesystem path
        const project = await Models.projects().findOne({ projectId });
        
        // Determine the project directory path
        const projectsDir = process.env.PROJECTS_DIR || process.env.PROJECTS_BASE_PATH || path.join(process.cwd(), 'projects');
        let projectDir;
        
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
        resolve();
      } catch (error) {
        reject(new Error(`Failed to sync file to container: ${error.message}`));
      }
    });
  }

  /**
   * Reset container workspace (clean for reuse)
   * @param {string} containerId - Container ID
   * @returns {Promise<void>}
   */
  static async resetContainer(containerId) {
    return new Promise(async (resolve, reject) => {
      try {
        // Clear workspace directory
        const result = await this.execInContainer(containerId, 'rm -rf /workspace/* /workspace/.*  2>/dev/null || true');
        
        log.debug(`Container ${containerId} workspace reset`);
        resolve();
      } catch (error) {
        reject(new Error(`Failed to reset container: ${error.message}`));
      }
    });
  }

  /**
   * Recycle a container (stop, reset, and return to pool)
   * @param {string} containerId - Container ID
   * @returns {Promise<void>}
   */
  static async recycleContainer(containerId) {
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
      throw new Error(`Failed to recycle container: ${error.message}`);
    }
  }

  /**
   * Get container stats (cpu %, mem usage/limit, net/block IO) in human-readable strings
   */
  static async getContainerStats(containerId) {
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

      statsProcess.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      statsProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      statsProcess.on('close', (code) => {
        if (code !== 0) {
          return reject(new Error(stderr.trim() || `docker stats failed with code ${code}`));
        }

        const line = stdout.trim();
        if (!line) {
          return resolve(null);
        }

        const [cpu, memory, netIO, blockIO] = line.split('|');
        resolve({ cpu, memory, netIO, blockIO });
      });
    });
  }

  /**
   * Release a container from a project (prepare for recycling)
   * @param {string} containerId - Container ID
   * @param {string} projectPath - Host path to sync before release
   * @returns {Promise<void>}
   */
  static async releaseContainer(containerId, projectPath) {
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
      throw new Error(`Failed to release container: ${error.message}`);
    }
  }

  // ============================================
  // PORT MANAGEMENT METHODS
  // ============================================

  /**
   * Find an available port on the host
   * @param {number} startPort - Starting port to search from
   * @returns {Promise<number>} Available port
   */
  static async findAvailablePort(startPort = null) {
    const start = startPort || containerConfig.portAllocation.startPort;
    const end = containerConfig.portAllocation.endPort;
    const reserved = containerConfig.portAllocation.reservedPorts;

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
   * @returns {Promise<number[]>} Array of used ports
   */
  static async getUsedPorts() {
    return new Promise((resolve) => {
      const result = spawnSync('docker', [
        'ps',
        '--format', '{{.Ports}}'
      ]);

      if (result.status !== 0) {
        resolve([]);
        return;
      }

      const output = result.stdout.toString();
      const ports = [];
      
      // Parse port mappings like "0.0.0.0:10001->3000/tcp"
      const portRegex = /(\d+)->(\d+)/g;
      let match;
      
      while ((match = portRegex.exec(output)) !== null) {
        ports.push(parseInt(match[1]));
      }

      resolve(ports);
    });
  }

  /**
   * Check if a port is available on the host
   * @param {number} port - Port to check
   * @returns {Promise<boolean>} True if available
   */
  static async isPortAvailable(port) {
    return new Promise((resolve) => {
      try {
        const result = execSync(`lsof -i:${port} || true`, { encoding: 'utf8' });
        resolve(result.trim() === '');
      } catch {
        resolve(true);
      }
    });
  }

  /**
   * Get port mappings for a container
   * @param {string} containerId - Container ID
   * @returns {Promise<Object>} Port mappings { hostPort: containerPort }
   */
  static async getContainerPorts(containerId) {
    return new Promise((resolve) => {
      const result = spawnSync('docker', [
        'port',
        containerId
      ]);

      if (result.status !== 0) {
        resolve({});
        return;
      }

      const output = result.stdout.toString();
      const ports = {};
      
      // Parse output like "3000/tcp -> 0.0.0.0:10001"
      const lines = output.trim().split('\n');
      lines.forEach(line => {
        const match = line.match(/(\d+)\/\w+\s+->\s+[\d.]+:(\d+)/);
        if (match) {
          ports[parseInt(match[2])] = parseInt(match[1]);
        }
      });

      resolve(ports);
    });
  }

  // ============================================
  // CONTAINER METRICS & HEALTH METHODS
  // ============================================

  /**
   * Get container resource metrics (CPU, memory)
   * @param {string} containerId - Container ID
   * @returns {Promise<Object>} Container metrics
   */
  static async getContainerMetrics(containerId) {
    return new Promise((resolve) => {
      const result = spawnSync('docker', [
        'stats',
        '--no-stream',
        '--format', '{{json .}}',
        containerId
      ]);

      if (result.status !== 0) {
        resolve(null);
        return;
      }

      try {
        const metrics = JSON.parse(result.stdout.toString());
        resolve({
          cpuPercentage: parseFloat(metrics.CPUPerc?.replace('%', '') || 0),
          memoryUsage: metrics.MemUsage || '0B / 0B',
          memoryPercentage: parseFloat(metrics.MemPerc?.replace('%', '') || 0),
          networkIO: metrics.NetIO || '0B / 0B',
          blockIO: metrics.BlockIO || '0B / 0B',
          pids: parseInt(metrics.PIDs || 0)
        });
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * Check container health status
   * @param {string} containerId - Container ID
   * @returns {Promise<Object>} Health status
   */
  static async checkContainerHealth(containerId) {
    const status = await this.getContainerStatus(containerId);
    const metrics = await this.getContainerMetrics(containerId);
    
    const health = {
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
   * @param {string} containerId - Container ID
   * @param {string} type - Container type (python|nextjs|nodejs)
   * @returns {Promise<void>}
   */
  static async warmupContainer(containerId, type) {
    const warmupCommands = {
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
        log.warn(`Warmup command failed: ${cmd} - ${error.message}`);
      }
    }

    log.debug(`Container ${containerId} warmed up (${type})`);
  }

  // ============================================
  // UTILITY METHODS
  // ============================================

  /**
   * List all containers matching a name pattern
   * @param {string} namePattern - Container name pattern
   * @returns {Promise<Array>} Array of container info
   */
  static async listContainers(namePattern = '') {
    return new Promise((resolve) => {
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
        resolve([]);
        return;
      }

      const output = result.stdout.toString().trim();
      if (!output) {
        resolve([]);
        return;
      }

      const containers = output.split('\n').map(line => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      }).filter(Boolean);

      resolve(containers);
    });
  }

  /**
   * Check if Docker is available and running
   * @returns {Promise<boolean>}
   */
  static async isDockerAvailable() {
    return new Promise((resolve) => {
      const result = spawnSync('docker', ['info']);
      resolve(result.status === 0);
    });
  }

  /**
   * Create Docker network if it doesn't exist
   * @param {string} networkName - Network name
   * @returns {Promise<void>}
   */
  static async ensureNetworkExists(networkName = null) {
    const network = networkName || containerConfig.network.networkName;
    
    return new Promise((resolve, reject) => {
      // Check if network exists
      const inspectResult = spawnSync('docker', ['network', 'inspect', network]);
      
      if (inspectResult.status === 0) {
        resolve(); // Network exists
        return;
      }

      // Create network
      const createResult = spawnSync('docker', [
        'network', 'create',
        '--driver', 'bridge',
        network
      ]);

      if (createResult.status === 0) {
        log.info(`Docker network created: ${network}`);
        resolve();
      } else {
        reject(new Error(`Failed to create network: ${createResult.stderr?.toString()}`));
      }
    });
  }

  /**
   * Pull a Docker image if not present locally
   * @param {string} imageName - Image name with tag
   * @returns {Promise<void>}
   */
  static async ensureImageExists(imageName) {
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

      pullProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });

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

module.exports = DockerUtils;