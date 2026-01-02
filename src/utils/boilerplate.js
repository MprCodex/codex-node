const fs = require('fs').promises;
const path = require('path');
const { spawn } = require('child_process');

class BoilerplateUtils {
  /**
   * Initialize project based on type
   */
  static async initProject(projectDir, type, projectName) {
    switch (type.toLowerCase()) {
      case 'nextjs':
        return await this.initNextJS(projectDir, projectName);
      case 'react':
        return await this.initReact(projectDir, projectName);
      case 'vue':
        return await this.initVue(projectDir, projectName);
      case 'python':
        return await this.initPython(projectDir, projectName);
      case 'flask':
        return await this.initFlask(projectDir, projectName);
      case 'express':
        return await this.initExpress(projectDir, projectName);
      default:
        throw new Error(`Unknown project type: ${type}`);
    }
  }

  static async initNextJS(projectDir, projectName) {
    await this.execCommand('npx', [
      'create-next-app@latest',
      '.',
      '--typescript',
      '--tailwind',
      '--app',
      '--no-git'
    ], projectDir);

    await this.createDockerfile(projectDir, 'nextjs');
    return { type: 'nextjs', entryPoint: 'npm run dev', port: 3000 };
  }

  static async initReact(projectDir, projectName) {
    await this.execCommand('npx', [
      'create-react-app',
      '.',
      '--template', 'typescript'
    ], projectDir);

    await this.createDockerfile(projectDir, 'react');
    return { type: 'react', entryPoint: 'npm start', port: 3000 };
  }

  static async initVue(projectDir, projectName) {
    await this.execCommand('npx', [
      'create-vue@latest',
      '.',
      '--typescript',
      '--jsx',
      '--router',
      '--force'
    ], projectDir);

    await this.createDockerfile(projectDir, 'vue');
    return { type: 'vue', entryPoint: 'npm run dev', port: 5173 };
  }

  static async initPython(projectDir, projectName) {
    // Create basic Python structure
    await fs.writeFile(
      path.join(projectDir, 'main.py'),
      'print("Hello from Python!")\n'
    );
    
    await fs.writeFile(
      path.join(projectDir, 'requirements.txt'),
      ''
    );

    await this.createDockerfile(projectDir, 'python');
    return { type: 'python', entryPoint: 'python main.py', port: 8000 };
  }

  static async initFlask(projectDir, projectName) {
    // Create Flask app structure
    const appCode = `from flask import Flask, jsonify

app = Flask(__name__)

@app.route('/')
def hello():
    return jsonify({"message": "Hello from Flask!"})

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)
`;

    await fs.writeFile(path.join(projectDir, 'app.py'), appCode);
    await fs.writeFile(
      path.join(projectDir, 'requirements.txt'),
      'flask==3.0.0\nflask-cors==4.0.0\n'
    );

    await this.createDockerfile(projectDir, 'flask');
    return { type: 'flask', entryPoint: 'python app.py', port: 5000 };
  }

  static async initExpress(projectDir, projectName) {
    // Create package.json
    const packageJson = {
      name: projectName,
      version: '1.0.0',
      type: 'module',
      scripts: {
        start: 'node index.js',
        dev: 'nodemon index.js'
      },
      dependencies: {
        express: '^4.18.2',
        cors: '^2.8.5'
      },
      devDependencies: {
        nodemon: '^3.0.2'
      }
    };

    await fs.writeFile(
      path.join(projectDir, 'package.json'),
      JSON.stringify(packageJson, null, 2)
    );

    // Create index.js
    const indexCode = `import express from 'express';
import cors from 'cors';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({ message: 'Hello from Express!' });
});

app.listen(PORT, () => {
  console.log(\`Server running on port \${PORT}\`);
});
`;

    await fs.writeFile(path.join(projectDir, 'index.js'), indexCode);
    await this.createDockerfile(projectDir, 'express');

    // Install dependencies
    await this.execCommand('npm', ['install'], projectDir);

    return { type: 'express', entryPoint: 'npm start', port: 3000 };
  }

  /**
   * Create Dockerfile based on project type
   */
  static async createDockerfile(projectDir, type) {
    let dockerfileContent = '';

    switch (type) {
      case 'nextjs':
      case 'react':
      case 'vue':
      case 'express':
        dockerfileContent = `FROM node:18-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

EXPOSE ${type === 'vue' ? 5173 : 3000}

CMD ["tail", "-f", "/dev/null"]
`;
        break;

      case 'python':
        dockerfileContent = `FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

CMD ["tail", "-f", "/dev/null"]
`;
        break;

      case 'flask':
        dockerfileContent = `FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 5000

CMD ["tail", "-f", "/dev/null"]
`;
        break;
    }

    await fs.writeFile(path.join(projectDir, 'Dockerfile'), dockerfileContent);
  }

  /**
   * Execute command and return promise
   */
  static execCommand(command, args, cwd) {
    return new Promise((resolve, reject) => {
      const process = spawn(command, args, { cwd, stdio: 'inherit' });

      process.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Command failed with code ${code}`));
        }
      });

      process.on('error', reject);
    });
  }
}

module.exports = BoilerplateUtils;