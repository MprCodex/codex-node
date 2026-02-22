/**
 * Project Service
 * Handles project lifecycle: creation, initialization, deletion
 */

const fs = require('fs').promises;
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { Models } = require('../models');
const containerService = require('./containerService');
const boilerplate = require('../utils/boilerplate');
const { projectLogger: log } = require('../utils/logger');

const PROJECTS_BASE_PATH = path.resolve(process.env.PROJECTS_DIR || process.env.PROJECTS_BASE_PATH || path.join(process.cwd(), 'projects'));

class ProjectService {
  /**
   * Create a new project with all resources
   * @param {string} userId - Creator's user ID
   * @param {string} teamId - Team ID
   * @param {Object} projectData - Project details
   * @returns {Promise<Object>} Created project with container info
   */
  async createProject(userId, teamId, projectData) {
    const { name, type = 'nodejs', description = '' } = projectData;

    // Validate inputs
    if (!name || !teamId) {
      throw new Error('Project name and team ID are required');
    }

    const supportedTypes = ['python', 'nodejs', 'nextjs', 'flask', 'express', 'react'];
    if (!supportedTypes.includes(type)) {
      throw new Error(`Unsupported project type: ${type}. Supported: ${supportedTypes.join(', ')}`);
    }

    // Verify team exists and user is member
    const team = await Models.teams().findOne({ teamId });
    if (!team) {
      throw new Error('Team not found');
    }

    const isMember = team.members.some(m => String(m.userId) === String(userId));
    if (!isMember) {
      throw new Error('User is not a team member');
    }

    const projectId = uuidv4();
    const projectPath = path.join(PROJECTS_BASE_PATH, teamId, projectId);
    let containerInfo = null;

    try {
      // Step 1: Create project directory
      await fs.mkdir(projectPath, { recursive: true });
      log.debug(`Created directory: ${projectPath}`);

      // Step 2: Initialize project files based on type
      await this.initializeProjectFiles(projectPath, type, name);
      log.debug(`Initialized ${type} project files`);

      // Step 3: Calculate filesystem stats
      const filesystemStats = await this.getFilesystemStats(projectPath);

      // Step 4: Create project document
      const project = {
        projectId,
        name,
        description,
        type,
        teamId,
        createdBy: userId,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastAccessedAt: new Date(),
        
        container: {
          containerId: null,
          containerName: null,
          imageName: null,
          status: 'creating',
          assignedAt: null,
          lastUsed: null,
          hostPort: null,
          internalPort: null,
          error: null
        },
        
        filesystem: {
          projectPath,
          totalSize: filesystemStats.totalSize,
          fileCount: filesystemStats.fileCount,
          lastSyncedAt: new Date()
        },
        
        metadata: this.getDefaultMetadata(type, name)
      };

      await Models.projects().insertOne(project);
      log.info(`Created project document: ${projectId}`);

      // Step 5: Add project to team
      await Models.teams().updateOne(
        { teamId },
        { $push: { projects: projectId } }
      );

      // Step 6: Assign container (can fail gracefully)
      try {
        containerInfo = await containerService.assignContainer(projectId, type, teamId);
        
        // Update project with container info
        await Models.projects().updateOne(
          { projectId },
          {
            $set: {
              'container.containerId': containerInfo.containerId,
              'container.containerName': containerInfo.containerName,
              'container.imageName': containerInfo.imageName || `codex-${type}:latest`,
              'container.status': 'running',
              'container.assignedAt': new Date(),
              'container.lastUsed': new Date(),
              'container.hostPort': containerInfo.hostPort,
              'container.internalPort': containerInfo.internalPort,
              'container.error': null
            }
          }
        );
        
        project.container = {
          ...project.container,
          containerId: containerInfo.containerId,
          containerName: containerInfo.containerName,
          status: 'running',
          hostPort: containerInfo.hostPort,
          internalPort: containerInfo.internalPort
        };
      } catch (containerError) {
        log.error(`Container assignment failed: ${containerError.message}`);
        
        await Models.projects().updateOne(
          { projectId },
          {
            $set: {
              'container.status': 'error',
              'container.error': containerError.message
            }
          }
        );
        
        project.container.status = 'error';
        project.container.error = containerError.message;
      }

      // Step 7: Index project files in MongoDB
      await this.indexProjectFiles(projectId, projectPath);

      log.success(`Project created successfully: ${projectId}`);

      return {
        project,
        containerInfo: containerInfo ? {
          containerId: containerInfo.containerId,
          hostPort: containerInfo.hostPort,
          status: 'running',
          accessUrl: `http://localhost:${containerInfo.hostPort}`
        } : null
      };

    } catch (error) {
      log.error(`Error creating project: ${error.message}`);
      
      // Rollback: clean up directory
      try {
        await fs.rm(projectPath, { recursive: true, force: true });
      } catch (cleanupError) {
        log.error(`Failed to cleanup directory: ${cleanupError.message}`);
      }

      // Rollback: remove from team
      await Models.teams().updateOne(
        { teamId },
        { $pull: { projects: projectId } }
      ).catch(() => {});

      // Rollback: delete project document
      await Models.projects().deleteOne({ projectId }).catch(() => {});

      // Rollback: release container
      if (containerInfo?.containerId) {
        await containerService.releaseContainer(projectId, false).catch(() => {});
      }

      throw error;
    }
  }

  /**
   * Initialize project files based on type
   */
  async initializeProjectFiles(projectPath, type, projectName) {
    const safeName = projectName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    
    switch (type) {
      case 'python':
      case 'flask':
        await this.initPythonProject(projectPath, projectName, safeName, type === 'flask');
        break;
      case 'nodejs':
      case 'express':
        await this.initNodeJSProject(projectPath, projectName, safeName, type === 'express');
        break;
      case 'nextjs':
      case 'react':
        await this.initNextJSProject(projectPath, projectName, safeName, type === 'react');
        break;
      default:
        await this.initNodeJSProject(projectPath, projectName, safeName, false);
    }
  }

  /**
   * Initialize Python project
   */
  async initPythonProject(projectPath, name, safeName, isFlask) {
    if (isFlask) {
      // Flask project
      const appPy = `"""
${name} - Flask Application
"""
from flask import Flask, jsonify

app = Flask(__name__)

@app.route('/')
def home():
    return jsonify({
        'message': 'Hello from ${name}!',
        'framework': 'Flask'
    })

@app.route('/health')
def health():
    return jsonify({'status': 'healthy'})

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=8000, debug=True)
`;
      await fs.writeFile(path.join(projectPath, 'app.py'), appPy);

      const requirements = `flask==3.0.0
python-dotenv==1.0.0
gunicorn==21.2.0
`;
      await fs.writeFile(path.join(projectPath, 'requirements.txt'), requirements);
    } else {
      // Basic Python project
      const mainPy = `"""
${name}
A Python project created with CodeX
"""

def main():
    print("Hello from ${name}!")

if __name__ == "__main__":
    main()
`;
      await fs.writeFile(path.join(projectPath, 'main.py'), mainPy);

      const requirements = `requests==2.31.0
python-dotenv==1.0.0
`;
      await fs.writeFile(path.join(projectPath, 'requirements.txt'), requirements);
    }

    // Common files
    const readme = `# ${name}

A Python project created with CodeX.

## Getting Started

\`\`\`bash
pip install -r requirements.txt
python ${isFlask ? 'app.py' : 'main.py'}
\`\`\`
`;
    await fs.writeFile(path.join(projectPath, 'README.md'), readme);

    const gitignore = `__pycache__/
*.py[cod]
*$py.class
.env
.venv/
venv/
dist/
build/
*.egg-info/
`;
    await fs.writeFile(path.join(projectPath, '.gitignore'), gitignore);
  }

  /**
   * Initialize Node.js project
   */
  async initNodeJSProject(projectPath, name, safeName, isExpress) {
    const packageJson = {
      name: safeName,
      version: '1.0.0',
      description: `${name} - Created with CodeX`,
      main: 'index.js',
      scripts: {
        start: 'node index.js',
        dev: 'nodemon index.js'
      },
      dependencies: isExpress ? { express: '^4.18.2' } : {},
      devDependencies: { nodemon: '^3.0.2' }
    };
    await fs.writeFile(path.join(projectPath, 'package.json'), JSON.stringify(packageJson, null, 2));

    let indexJs;
    if (isExpress) {
      indexJs = `const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.get('/', (req, res) => {
  res.json({ 
    message: 'Hello from ${name}!',
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(\`Server running on port \${PORT}\`);
});
`;
    } else {
      indexJs = `// ${name}
// A Node.js project created with CodeX

console.log('Hello from ${name}!');

// Your code here
`;
    }
    await fs.writeFile(path.join(projectPath, 'index.js'), indexJs);

    const readme = `# ${name}

A Node.js project created with CodeX.

## Getting Started

\`\`\`bash
npm install
npm ${isExpress ? 'start' : 'run dev'}
\`\`\`
`;
    await fs.writeFile(path.join(projectPath, 'README.md'), readme);

    const gitignore = `node_modules/
.env
dist/
.DS_Store
`;
    await fs.writeFile(path.join(projectPath, '.gitignore'), gitignore);
  }

  /**
   * Initialize Next.js project
   */
  async initNextJSProject(projectPath, name, safeName, isReact) {
    const packageJson = {
      name: safeName,
      version: '0.1.0',
      private: true,
      scripts: {
        dev: 'next dev',
        build: 'next build',
        start: 'next start',
        lint: 'next lint'
      },
      dependencies: {
        next: '^14.0.0',
        react: '^18.2.0',
        'react-dom': '^18.2.0'
      }
    };
    await fs.writeFile(path.join(projectPath, 'package.json'), JSON.stringify(packageJson, null, 2));

    // Create app directory
    await fs.mkdir(path.join(projectPath, 'app'), { recursive: true });

    const pageJs = `export default function Home() {
  return (
    <main className="min-h-screen p-8">
      <h1 className="text-4xl font-bold">${name}</h1>
      <p className="mt-4">A Next.js project created with CodeX</p>
    </main>
  );
}
`;
    await fs.writeFile(path.join(projectPath, 'app', 'page.js'), pageJs);

    const layoutJs = `export const metadata = {
  title: '${name}',
  description: 'Created with CodeX',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`;
    await fs.writeFile(path.join(projectPath, 'app', 'layout.js'), layoutJs);

    const readme = `# ${name}

A Next.js project created with CodeX.

## Getting Started

\`\`\`bash
npm install
npm run dev
\`\`\`

Open [http://localhost:3000](http://localhost:3000)
`;
    await fs.writeFile(path.join(projectPath, 'README.md'), readme);

    const gitignore = `node_modules/
.next/
out/
.env
.DS_Store
`;
    await fs.writeFile(path.join(projectPath, '.gitignore'), gitignore);

    const nextConfig = `/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
};

module.exports = nextConfig;
`;
    await fs.writeFile(path.join(projectPath, 'next.config.js'), nextConfig);
  }

  /**
   * Get default metadata for project type
   */
  getDefaultMetadata(type, name) {
    const metadata = {
      python: {
        framework: 'python',
        entryCommand: 'python main.py',
        buildCommand: 'pip install -r requirements.txt',
        installedPackages: [],
        envVars: {},
        dependencies: {}
      },
      flask: {
        framework: 'flask',
        entryCommand: 'python app.py',
        buildCommand: 'pip install -r requirements.txt',
        installedPackages: ['flask'],
        envVars: { FLASK_ENV: 'development' },
        dependencies: {}
      },
      nodejs: {
        framework: 'nodejs',
        entryCommand: 'node index.js',
        buildCommand: 'npm install',
        installedPackages: [],
        envVars: {},
        dependencies: {}
      },
      express: {
        framework: 'express',
        entryCommand: 'node index.js',
        buildCommand: 'npm install',
        installedPackages: ['express'],
        envVars: {},
        dependencies: {}
      },
      nextjs: {
        framework: 'nextjs',
        entryCommand: 'npm run dev',
        buildCommand: 'npm install',
        installedPackages: ['next', 'react', 'react-dom'],
        envVars: {},
        dependencies: {}
      },
      react: {
        framework: 'react',
        entryCommand: 'npm run dev',
        buildCommand: 'npm install',
        installedPackages: ['react', 'react-dom'],
        envVars: {},
        dependencies: {}
      }
    };

    return metadata[type] || metadata.nodejs;
  }

  /**
   * Get filesystem statistics
   */
  async getFilesystemStats(projectPath) {
    let totalSize = 0;
    let fileCount = 0;

    const calculateSize = async (dirPath) => {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        
        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry.name);
          
          if (entry.isDirectory()) {
            // Skip common ignored directories
            if (!['node_modules', '.git', '__pycache__', '.next'].includes(entry.name)) {
              await calculateSize(fullPath);
            }
          } else {
            const stats = await fs.stat(fullPath);
            totalSize += stats.size;
            fileCount++;
          }
        }
      } catch (error) {
        log.error(`Error calculating size: ${error.message}`);
      }
    };

    await calculateSize(projectPath);
    return { totalSize, fileCount };
  }

  /**
   * Index project files in MongoDB
   */
  async indexProjectFiles(projectId, projectPath) {
    const files = [];

    const indexDirectory = async (dirPath, relativePath = '') => {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        
        for (const entry of entries) {
          const entryRelativePath = relativePath ? path.join(relativePath, entry.name) : entry.name;
          const entryFullPath = path.join(dirPath, entry.name);
          
          // Skip ignored directories
          if (entry.isDirectory() && ['node_modules', '.git', '__pycache__', '.next', 'venv'].includes(entry.name)) {
            continue;
          }

          if (entry.isDirectory()) {
            files.push({
              fileId: uuidv4(),
              projectId,
              path: entryRelativePath,
              name: entry.name,
              type: 'directory',
              extension: '',
              size: 0,
              content: null,
              isLarge: false,
              mimeType: 'inode/directory',
              lockedBy: null,
              lockedAt: null,
              version: 1,
              lastModifiedBy: null,
              createdAt: new Date(),
              updatedAt: new Date()
            });

            await indexDirectory(entryFullPath, entryRelativePath);
          } else {
            const stats = await fs.stat(entryFullPath);
            const extension = path.extname(entry.name);
            const isLarge = stats.size > 1024 * 1024;
            
            let content = null;
            if (!isLarge && this.isTextFile(extension)) {
              try {
                content = await fs.readFile(entryFullPath, 'utf-8');
              } catch {
                content = null;
              }
            }

            files.push({
              fileId: uuidv4(),
              projectId,
              path: entryRelativePath,
              name: entry.name,
              type: 'file',
              extension,
              size: stats.size,
              content,
              isLarge,
              mimeType: this.getMimeType(extension),
              lockedBy: null,
              lockedAt: null,
              version: 1,
              lastModifiedBy: null,
              createdAt: new Date(),
              updatedAt: new Date()
            });
          }
        }
      } catch (error) {
        log.error(`Error indexing directory: ${error.message}`);
      }
    };

    await indexDirectory(projectPath);

    if (files.length > 0) {
      await Models.projectFiles().insertMany(files);
      log.debug(`Indexed ${files.length} files for project ${projectId}`);
    }

    return files.length;
  }

  /**
   * Check if file extension is text-based
   */
  isTextFile(extension) {
    const textExtensions = [
      '.js', '.jsx', '.ts', '.tsx', '.json', '.md', '.txt',
      '.html', '.css', '.scss', '.less', '.py', '.rb', '.go',
      '.java', '.c', '.cpp', '.h', '.hpp', '.yaml', '.yml',
      '.toml', '.ini', '.cfg', '.env', '.sh', '.bash', '.zsh',
      '.sql', '.graphql', '.xml', '.svg'
    ];
    return textExtensions.includes(extension.toLowerCase());
  }

  /**
   * Get MIME type from extension
   */
  getMimeType(extension) {
    const mimeTypes = {
      '.js': 'text/javascript',
      '.jsx': 'text/javascript',
      '.ts': 'text/typescript',
      '.tsx': 'text/typescript',
      '.json': 'application/json',
      '.md': 'text/markdown',
      '.txt': 'text/plain',
      '.html': 'text/html',
      '.css': 'text/css',
      '.py': 'text/x-python',
      '.yml': 'text/yaml',
      '.yaml': 'text/yaml',
      '.xml': 'application/xml',
      '.svg': 'image/svg+xml'
    };
    return mimeTypes[extension.toLowerCase()] || 'application/octet-stream';
  }

  /**
   * Delete a project and all its resources
   */
  async deleteProject(projectId, userId) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    // Verify permission
    const team = await Models.teams().findOne({ teamId: project.teamId });
    if (!team) {
      throw new Error('Team not found');
    }

    const member = team.members.find(m => String(m.userId) === String(userId));
    const hasPermission = 
      String(project.createdBy) === String(userId) ||
      ['owner', 'admin'].includes(member?.role);

    if (!hasPermission) {
      throw new Error('Permission denied: only project creator or team admin can delete');
    }

    // Step 1: Release container
    try {
      await containerService.releaseContainer(projectId, false);
    } catch (error) {
      log.error(`Failed to release container: ${error.message}`);
    }

    // Step 2: Delete project files from disk
    if (project.filesystem?.projectPath) {
      try {
        await fs.rm(project.filesystem.projectPath, { recursive: true, force: true });
      } catch (error) {
        log.error(`Failed to delete files: ${error.message}`);
      }
    }

    // Step 3: Clean up MongoDB
    await Models.projectFiles().deleteMany({ projectId });
    await Models.fileLocks().deleteMany({ projectId });
    await Models.sessions().deleteMany({ projectId });
    await Models.containerMappings().deleteMany({ projectId });
    await Models.projects().deleteOne({ projectId });
    
    // Step 4: Remove from team
    await Models.teams().updateOne(
      { teamId: project.teamId },
      { $pull: { projects: projectId } }
    );

    log.info(`Project deleted: ${projectId}`);

    return { success: true, message: 'Project deleted successfully' };
  }

  /**
   * Get project with container status
   */
  async getProject(projectId, userId) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    // Verify access
    const team = await Models.teams().findOne({ teamId: project.teamId });
    const isMember = team?.members.some(m => String(m.userId) === String(userId));
    
    if (!isMember) {
      throw new Error('Access denied');
    }

    // Get real-time container status
    if (project.container?.containerId) {
      const containerDetails = await containerService.getProjectContainer(projectId);
      if (containerDetails) {
        project.container.status = containerDetails.status;
      }
    }

    return project;
  }
}

module.exports = new ProjectService();
