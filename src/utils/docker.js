const { spawn, spawnSync } = require('child_process');
const fs = require('fs').promises;
const path = require('path');

class DockerUtils {
  /**
   * Build a custom Docker image for a project
   */
  static async buildImage(projectDir, projectId, type) {
    return new Promise((resolve, reject) => {
      const imageName = `proj-${projectId}-${type}`;
      
      console.log(`Building Docker image: ${imageName}`);
      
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
        console.log(`Build: ${data.toString()}`);
      });

      buildProcess.stderr.on('data', (data) => {
        stderr += data.toString();
        console.error(`Build Error: ${data.toString()}`);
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
        console.log(`Container ${containerId} paused`);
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
        console.log(`Container ${containerId} unpaused`);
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
        console.log(`Container ${containerId} started`);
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
        console.log(`Container ${containerId} stopped`);
        resolve();
      } else {
        reject(new Error(`Failed to stop container: ${stopProcess.stderr.toString()}`));
      }
    });
  }

  /**
   * Execute command in container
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
   * Remove container
   */
  static async removeContainer(containerId, force = false) {
    const args = ['rm'];
    if (force) args.push('-f');
    args.push(containerId);

    const result = spawnSync('docker', args);
    return result.status === 0;
  }
}

module.exports = DockerUtils;