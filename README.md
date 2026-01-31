# Collaborative AI-Enabled Coding Platform - Backend

A real-time collaborative coding platform backend with Docker-based code execution, file locking, and team management.

## Features

- 🚀 **Project Initialization**: Create projects from templates (Next.js, React, Vue, Python, Flask, Express)
- 🐳 **Docker Integration**: Isolated, persistent container execution per project
- 🏊 **Container Pool**: Pre-warmed containers for instant project startup
- 🔄 **Container Lifecycle**: Automatic pause/resume based on activity
- 🔒 **File Locking**: Team-based file locking to prevent concurrent edits
- ⚡ **Real-Time Collaboration**: WebSocket-based live editing and terminal streaming
- 👥 **Team Management**: Multi-user teams with role-based access control
- 🔐 **JWT Authentication**: Secure user authentication and authorization
- 💾 **MongoDB Storage**: Persistent storage for users, teams, projects, and sessions

## Tech Stack

- **Runtime**: Node.js 18+
- **Framework**: Express.js
- **Database**: MongoDB
- **Real-time**: Socket.io
- **Containers**: Docker
- **Authentication**: JWT

## Prerequisites

- Node.js 18+
- MongoDB 6+
- Docker Engine 20.10+
- At least 4GB RAM
- 10GB+ disk space for projects

## Installation

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd collaborative-coding-backend
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   
   Edit `.env` and set your configuration:
   ```env
   PORT=3000
   MONGODB_URI=mongodb://localhost:27017/collaborative-coding
   JWT_SECRET=your-super-secret-key
   PROJECTS_DIR=/var/codex/projects
   
   # Container Pool (optional)
   ENABLE_CONTAINER_POOL=true
   POOL_SIZE_PYTHON=3
   POOL_SIZE_NEXTJS=3
   POOL_SIZE_NODEJS=3
   ```

4. **Create projects directory**
   ```bash
   sudo mkdir -p /var/codex/projects
   sudo chmod 777 /var/codex/projects
   ```

5. **Start MongoDB** (if not running)
   ```bash
   # Using Docker
   docker run -d --name mongodb -p 27017:27017 mongo:6
   
   # Or using system service
   sudo systemctl start mongod
   ```

6. **Build Docker images** (for container pool)
   ```bash
   cd docker/images
   chmod +x build.sh
   ./build.sh
   ```

7. **Create Docker network**
   ```bash
   docker network create codex-network
   ```

## Running the Server

### Development Mode
```bash
npm run dev
```

### Production Mode
```bash
npm start
```

The server will start on `http://localhost:3000` (or the port specified in `.env`)

## Container Setup

For detailed container setup and configuration, see [docs/CONTAINER_SETUP.md](docs/CONTAINER_SETUP.md).

Quick overview:
- Pre-built images for Python, Next.js, and Node.js
- Container pool for instant allocation (< 2s)
- Automatic pause/resume based on activity
- File sync between host and container
- WebSocket events for real-time status updates

## API Documentation

### Authentication Endpoints

#### Register User
```http
POST /api/auth/register
Content-Type: application/json

{
  "email": "user@example.com",
  "username": "johndoe",
  "password": "securepassword"
}
```

#### Login
```http
POST /api/auth/login
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "securepassword"
}
```

#### Get Current User
```http
GET /api/auth/me
Authorization: Bearer <token>
```

### Team Endpoints

#### Create Team
```http
POST /api/teams
Authorization: Bearer <token>
Content-Type: application/json

{
  "name": "My Development Team"
}
```

#### Get User Teams
```http
GET /api/teams
Authorization: Bearer <token>
```

#### Add Team Member
```http
POST /api/teams/:teamId/members
Authorization: Bearer <token>
Content-Type: application/json

{
  "userEmail": "member@example.com",
  "role": "member"
}
```

### Project Endpoints

#### Create Project
```http
POST /api/projects/start
Authorization: Bearer <token>
Content-Type: application/json

{
  "name": "My Next.js App",
  "type": "nextjs",
  "teamId": "team-uuid"
}
```

Supported types: `nextjs`, `react`, `vue`, `python`, `flask`, `express`

#### Get Projects
```http
GET /api/projects
Authorization: Bearer <token>
```

#### Resume Project
```http
POST /api/projects/:projectId/resume
Authorization: Bearer <token>
```

#### Pause Project
```http
POST /api/projects/:projectId/pause
Authorization: Bearer <token>
```

### File Endpoints

#### Get File Tree
```http
GET /api/files/:projectId/tree
Authorization: Bearer <token>
```

#### Read File
```http
GET /api/files/:projectId/read?filepath=src/index.js
Authorization: Bearer <token>
```

#### Write File
```http
POST /api/files/:projectId/write
Authorization: Bearer <token>
Content-Type: application/json

{
  "filepath": "src/index.js",
  "content": "console.log('Hello World');"
}
```

#### Create File/Directory
```http
POST /api/files/:projectId/create
Authorization: Bearer <token>
Content-Type: application/json

{
  "filepath": "src/utils/helper.js",
  "type": "file"
}
```

## WebSocket Events

Connect to WebSocket with authentication:
```javascript
const socket = io('http://localhost:3000', {
  auth: {
    token: 'your-jwt-token'
  }
});
```

### Client → Server Events

#### Join Project
```javascript
socket.emit('join-project', {
  teamId: 'team-uuid',
  projectId: 'project-uuid'
});
```

#### Open File (Acquire Lock)
```javascript
socket.emit('open-file', {
  filename: 'src/index.js',
  projectId: 'project-uuid'
});
```

#### Close File (Release Lock)
```javascript
socket.emit('close-file', {
  filename: 'src/index.js'
});
```

#### File Edit
```javascript
socket.emit('file-edit', {
  filename: 'src/index.js',
  content: 'updated content',
  diff: { /* diff object */ }
});
```

#### Execute Command
```javascript
socket.emit('execute-command', {
  command: 'npm install'
});
```

### Server → Client Events

#### Active Locks
```javascript
socket.on('active-locks', (data) => {
  console.log('Current file locks:', data.locks);
});
```

#### File Locked
```javascript
socket.on('file-locked', (data) => {
  console.log(`File ${data.filename} is locked by ${data.lockedBy}`);
});
```

#### File Opened
```javascript
socket.on('file-opened', (data) => {
  console.log(`${data.username} opened ${data.filename}`);
});
```

#### File Update
```javascript
socket.on('file-update', (data) => {
  console.log('File updated:', data.filename);
  // Apply changes to editor
});
```

#### Terminal Output
```javascript
socket.on('terminal-output', (data) => {
  console.log(`[${data.type}]`, data.data);
});
```

## Project Structure

```
├── src/
│   ├── config/
│   │   └── database.js          # MongoDB configuration
│   ├── middleware/
│   │   ├── auth.js              # JWT authentication
│   │   ├── errorHandler.js      # Error handling
│   │   └── teamAuth.js          # Team authorization
│   ├── models/
│   │   └── index.js             # Database models
│   ├── routes/
│   │   ├── auth.routes.js       # Authentication routes
│   │   ├── team.routes.js       # Team management routes
│   │   ├── project.routes.js    # Project management routes
│   │   └── file.routes.js       # File operations routes
│   ├── sockets/
│   │   └── index.js             # WebSocket handlers
│   ├── utils/
│   │   ├── docker.js            # Docker utilities
│   │   └── boilerplate.js       # Project initialization
│   └── server.js                # Main server entry point
├── .env.example                 # Environment variables template
├── .gitignore
├── package.json
└── README.md
```

## Database Collections

### users
```javascript
{
  userId: String (unique),
  email: String (unique),
  username: String,
  passwordHash: String,
  createdAt: Date,
  lastLogin: Date
}
```

### teams
```javascript
{
  teamId: String (unique),
  name: String,
  members: [
    {
      userId: String,
      role: String (owner|admin|member),
      joinedAt: Date
    }
  ],
  projects: [String],
  createdAt: Date,
  lastActive: Date
}
```

### projects
```javascript
{
  projectId: String (unique),
  name: String,
  type: String,
  containerId: String,
  status: String (running|paused|stopped),
  teamId: String,
  createdBy: String,
  createdAt: Date,
  lastAccessed: Date,
  port: Number,
  metadata: Object
}
```

### fileLocks
```javascript
{
  teamId: String,
  projectId: String,
  filename: String,
  lockedBy: String (userId),
  socketId: String,
  timestamp: Date (TTL indexed)
}
```

### sessions
```javascript
{
  socketId: String (unique),
  userId: String,
  teamId: String,
  projectId: String,
  activeFiles: [String],
  connectedAt: Date,
  lastActivity: Date
}
```

## Development Roadmap

### Phase 1: Core Foundation ✅
- [x] Project structure setup
- [x] MongoDB integration
- [x] Authentication system
- [x] Team management
- [x] Docker utilities

### Phase 2: Project Management ✅
- [x] Project initialization API
- [x] Boilerplate templates
- [x] Container lifecycle management
- [x] File operations

### Phase 3: Real-Time Collaboration 🚧
- [x] WebSocket setup
- [x] File locking mechanism
- [ ] Operational Transform/CRDT integration
- [ ] Terminal streaming optimization

### Phase 4: Enhancement
- [ ] Code AI integration
- [ ] Git integration
- [ ] Dependency management optimization
- [ ] Rate limiting
- [ ] Advanced monitoring

## Troubleshooting

### Docker Permission Issues
```bash
sudo usermod -aG docker $USER
newgrp docker
```

### MongoDB Connection Issues
Check if MongoDB is running:
```bash
sudo systemctl status mongod
```

### Port Already in Use
Change the PORT in `.env` file or kill the process:
```bash
lsof -ti:3000 | xargs kill -9
```

### Container Build Fails
Check Docker logs:
```bash
docker logs <container-id>
```

## Security Considerations

- Always use strong JWT secrets in production
- Enable CORS only for trusted origins
- Use HTTPS in production
- Implement rate limiting
- Regularly update dependencies
- Sanitize all user inputs
- Use Docker security best practices

## Performance Tips

- Use MongoDB indexes (already configured)
- Implement Redis for session management (future)
- Use container resource limits
- Implement project cleanup cron jobs
- Monitor container resource usage

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Submit a pull request

## License

MIT License

## Support

For issues and questions, please open an issue on GitHub.