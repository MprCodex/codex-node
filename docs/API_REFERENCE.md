# CodeX API Reference

Complete API documentation for the CodeX collaborative coding platform.

---

## Table of Contents

1. [Overview](#overview)
2. [Authentication](#authentication)
3. [Authentication APIs](#authentication-apis)
4. [Team APIs](#team-apis)
5. [Project APIs](#project-apis)
6. [File APIs](#file-apis)
7. [Container APIs](#container-apis)
8. [WebRTC APIs](#webrtc-apis)
9. [Team Chat](#team-chat)
10. [WebSocket Events](#websocket-events)
11. [Error Codes](#error-codes)
12. [Rate Limiting](#rate-limiting)
13. [SDKs & Examples](#sdks--examples)

> **Interactive docs:** the server (TypeScript + Fastify) generates an OpenAPI document from
> its route schemas and serves Swagger UI at `/docs` when `ENABLE_API_DOCS` is on (the
> default outside production).

---

## Overview

### Base URL

```
Development: http://localhost:3000
Production:  https://api.codex.example.com
```

### Request Format

All requests must include:
- `Content-Type: application/json` header for POST/PUT/PATCH requests
- `Authorization: Bearer <token>` header for authenticated endpoints

### Response Format

All responses follow this structure:

```json
// Success response
{
  "message": "Operation successful",
  "data": { ... }
}

// Error response
{
  "error": "Error message",
  "code": "ERROR_CODE",
  "details": { ... }
}

// Validation error response
{
  "errors": [
    {
      "msg": "Invalid value",
      "param": "email",
      "location": "body"
    }
  ]
}
```

### HTTP Status Codes

| Code | Meaning |
|------|---------|
| 200 | Success |
| 201 | Created |
| 400 | Bad Request - Invalid input |
| 401 | Unauthorized - Invalid or missing token |
| 403 | Forbidden - Access denied |
| 404 | Not Found |
| 409 | Conflict - Resource already exists |
| 413 | Payload Too Large |
| 423 | Locked - Resource is locked |
| 429 | Too Many Requests |
| 500 | Internal Server Error |
| 507 | Insufficient Storage |

---

## Authentication

CodeX uses JSON Web Tokens (JWT) for authentication.

### Token Structure

```
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.
eyJ1c2VySWQiOiIxMjM0NTY3ODkwIiwiaWF0IjoxNjE2MjM5MDIyfQ.
SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c
```

### Token Lifetime

- **Access Token**: 7 days
- **Recommended**: Refresh before expiry

### Including Token in Requests

```http
GET /api/projects HTTP/1.1
Host: localhost:3000
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
```

---

## Authentication APIs

### Register New User

Create a new user account.

```http
POST /api/auth/register
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| email | string | Yes | Valid email address |
| username | string | Yes | 3-30 characters |
| password | string | Yes | Minimum 6 characters |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "john@example.com",
    "username": "johndoe",
    "password": "SecurePass123"
  }'
```

**Success Response (201 Created):**

```json
{
  "message": "User registered successfully",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "userId": "550e8400-e29b-41d4-a716-446655440000",
    "email": "john@example.com",
    "username": "johndoe"
  }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Validation error | Invalid email, username, or password format |
| 409 | User already exists | Email or username already registered |

```json
// 409 Conflict
{
  "error": "User already exists",
  "field": "email"
}
```

---

### Login

Authenticate existing user.

```http
POST /api/auth/login
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| email | string | Yes | Registered email |
| password | string | Yes | User's password |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "john@example.com",
    "password": "SecurePass123"
  }'
```

**Success Response (200 OK):**

```json
{
  "message": "Login successful",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "userId": "550e8400-e29b-41d4-a716-446655440000",
    "email": "john@example.com",
    "username": "johndoe"
  }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Validation error | Invalid input format |
| 401 | Invalid credentials | Wrong email or password |

---

### Get Current User

Retrieve authenticated user's profile.

```http
GET /api/auth/me
```

**Headers:**
- `Authorization: Bearer <token>` (required)

**Example Request:**

```bash
curl http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "user": {
    "userId": "550e8400-e29b-41d4-a716-446655440000",
    "email": "john@example.com",
    "username": "johndoe",
    "createdAt": "2024-01-15T10:30:00.000Z",
    "lastLogin": "2024-01-20T14:45:00.000Z"
  }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 401 | Unauthorized | Invalid or expired token |
| 404 | User not found | User no longer exists |

---

### Update Profile

Change your username (trimmed, 3-30 characters).

```http
PATCH /api/auth/me
```

**Request Body:**

```json
{ "username": "newname" }
```

**Success Response (200 OK):**

```json
{
  "message": "Profile updated",
  "user": { "userId": "550e8400-...", "email": "john@example.com", "username": "newname" }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Username must be 3-30 characters | Invalid username |
| 409 | Username already taken | Another user has this username |

---

### Change Password

Rate limited to 5 requests per minute per IP. Tokens issued before the change stay valid until they expire.

```http
POST /api/auth/change-password
```

**Request Body:**

```json
{ "currentPassword": "old-secret", "newPassword": "new-secret" }
```

`newPassword` must be at least 6 characters.

**Success Response (200 OK):**

```json
{ "message": "Password updated" }
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Validation error | `newPassword` shorter than 6 characters |
| 401 | Current password is incorrect | Wrong `currentPassword` |
| 429 | Too many requests | Rate limit exceeded |

---

## Team APIs

All team endpoints require authentication.

### Create Team

Create a new team. Creator becomes owner.

```http
POST /api/teams
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| name | string | Yes | 3-50 characters |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/teams \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Backend Team"
  }'
```

**Success Response (201 Created):**

```json
{
  "message": "Team created successfully",
  "team": {
    "teamId": "660e8400-e29b-41d4-a716-446655440001",
    "name": "Backend Team",
    "members": [
      {
        "userId": "550e8400-e29b-41d4-a716-446655440000",
        "role": "owner",
        "joinedAt": "2024-01-15T10:30:00.000Z"
      }
    ],
    "projects": [],
    "createdAt": "2024-01-15T10:30:00.000Z",
    "lastActive": "2024-01-15T10:30:00.000Z"
  }
}
```

---

### Get User's Teams

List all teams the user is a member of.

```http
GET /api/teams
```

**Example Request:**

```bash
curl http://localhost:3000/api/teams \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "teams": [
    {
      "teamId": "660e8400-e29b-41d4-a716-446655440001",
      "name": "Backend Team",
      "members": [
        {
          "userId": "550e8400-e29b-41d4-a716-446655440000",
          "role": "owner",
          "joinedAt": "2024-01-15T10:30:00.000Z"
        }
      ],
      "projects": ["proj-123", "proj-456"],
      "createdAt": "2024-01-15T10:30:00.000Z"
    },
    {
      "teamId": "660e8400-e29b-41d4-a716-446655440002",
      "name": "Frontend Team",
      "members": [...],
      "projects": [...],
      "createdAt": "2024-01-16T09:00:00.000Z"
    }
  ]
}
```

---

### Get Team Details

Get specific team information.

```http
GET /api/teams/:teamId
```

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| teamId | string | Team's unique identifier |

**Example Request:**

```bash
curl http://localhost:3000/api/teams/660e8400-e29b-41d4-a716-446655440001 \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "team": {
    "teamId": "660e8400-e29b-41d4-a716-446655440001",
    "name": "Backend Team",
    "members": [
      {
        "userId": "550e8400-e29b-41d4-a716-446655440000",
        "role": "owner",
        "joinedAt": "2024-01-15T10:30:00.000Z"
      },
      {
        "userId": "550e8400-e29b-41d4-a716-446655440001",
        "role": "member",
        "joinedAt": "2024-01-16T11:00:00.000Z"
      }
    ],
    "projects": ["proj-123", "proj-456"],
    "createdAt": "2024-01-15T10:30:00.000Z",
    "lastActive": "2024-01-20T14:30:00.000Z"
  }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 403 | Not a team member | User is not a member of this team |
| 404 | Team not found | Team doesn't exist |

---

### Add Team Member

Invite a user to the team. Requires admin or owner role.

```http
POST /api/teams/:teamId/members
```

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| teamId | string | Team's unique identifier |

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| userEmail | string | Yes | Email of user to add |
| role | string | No | "member" (default) or "admin" |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/teams/660e8400.../members \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "userEmail": "jane@example.com",
    "role": "member"
  }'
```

**Success Response (201 Created):**

```json
{
  "message": "Member added successfully",
  "member": {
    "userId": "550e8400-e29b-41d4-a716-446655440002",
    "role": "member",
    "joinedAt": "2024-01-20T15:00:00.000Z"
  }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 403 | Insufficient permissions | Not admin or owner |
| 404 | User not found | Email not registered |
| 409 | Already a member | User is already in team |

---

### Remove Team Member

Remove a member from the team. Requires admin or owner role.

```http
DELETE /api/teams/:teamId/members/:userId
```

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| teamId | string | Team's unique identifier |
| userId | string | User's unique identifier |

**Example Request:**

```bash
curl -X DELETE http://localhost:3000/api/teams/660e8400.../members/550e8400... \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "message": "Member removed successfully"
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 403 | Cannot remove owner | Owners cannot be removed |
| 403 | Insufficient permissions | Not admin or owner |
| 404 | Member not found | User is not a team member |

---

### Change Member Role

Set a member's role to `member` or `admin`. Requires admin or owner role. The owner's role cannot be changed.

```http
PATCH /api/teams/:teamId/members/:userId
```

**Request Body:**

```json
{ "role": "admin" }
```

**Success Response (200 OK):**

```json
{
  "message": "Member role updated",
  "team": { "teamId": "660e8400-...", "name": "My Team", "members": [ { "userId": "550e8400-...", "role": "admin", "username": "johndoe", "email": "john@example.com" } ] }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Cannot change the team owner's role | Target is the team owner |
| 403 | Admin access required | Caller is not admin or owner |
| 404 | Member not found | Target user is not a team member |

---

### Leave Team

Remove yourself from a team. The owner cannot leave.

```http
POST /api/teams/:teamId/leave
```

**Success Response (200 OK):**

```json
{ "message": "Left team" }
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Team owner cannot leave the team | Caller owns the team |
| 403 | Not a team member | Caller is not in the team |

---

## Project APIs

All project endpoints require authentication.

### Create Project

Create a new project within a team.

```http
POST /api/projects
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| name | string | Yes | Project name |
| teamId | string | Yes | Team to create project in |
| type | string | No | "python", "nodejs", or "nextjs" (default: "nodejs") |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/projects \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "name": "My Python API",
    "teamId": "660e8400-e29b-41d4-a716-446655440001",
    "type": "python"
  }'
```

**Success Response (201 Created):**

```json
{
  "message": "Project created successfully",
  "project": {
    "projectId": "770e8400-e29b-41d4-a716-446655440001",
    "name": "My Python API",
    "type": "python",
    "teamId": "660e8400-e29b-41d4-a716-446655440001",
    "createdBy": "550e8400-e29b-41d4-a716-446655440000",
    "createdAt": "2024-01-20T15:30:00.000Z",
    "lastAccessed": "2024-01-20T15:30:00.000Z",
    "container": {
      "containerId": "abc123def456",
      "containerName": "proj-770e8400-python",
      "imageName": "codex-python:latest",
      "status": "running",
      "assignedAt": "2024-01-20T15:30:02.000Z",
      "hostPort": 10045,
      "internalPort": 8000,
      "error": null
    }
  }
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Unsupported project type | Type must be python, nodejs, or nextjs |
| 403 | Not a team member | User is not in the specified team |
| 404 | Team not found | Team doesn't exist |

---

### Get User's Projects

List all projects the user has access to.

```http
GET /api/projects
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| teamId | string | No | Filter by team |

**Example Request:**

```bash
# Get all projects
curl http://localhost:3000/api/projects \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."

# Get projects for specific team
curl "http://localhost:3000/api/projects?teamId=660e8400..." \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "projects": [
    {
      "projectId": "770e8400-e29b-41d4-a716-446655440001",
      "name": "My Python API",
      "type": "python",
      "teamId": "660e8400-e29b-41d4-a716-446655440001",
      "container": {
        "status": "running",
        "hostPort": 10045
      },
      "lastAccessed": "2024-01-20T15:30:00.000Z"
    },
    {
      "projectId": "770e8400-e29b-41d4-a716-446655440002",
      "name": "Frontend App",
      "type": "nextjs",
      "teamId": "660e8400-e29b-41d4-a716-446655440001",
      "container": {
        "status": "paused",
        "hostPort": 10046
      },
      "lastAccessed": "2024-01-19T10:00:00.000Z"
    }
  ]
}
```

---

### Get Project Details

Get specific project information.

```http
GET /api/projects/:projectId
```

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| projectId | string | Project's unique identifier |

**Example Request:**

```bash
curl http://localhost:3000/api/projects/770e8400-e29b-41d4-a716-446655440001 \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "project": {
    "projectId": "770e8400-e29b-41d4-a716-446655440001",
    "name": "My Python API",
    "type": "python",
    "teamId": "660e8400-e29b-41d4-a716-446655440001",
    "createdBy": "550e8400-e29b-41d4-a716-446655440000",
    "createdAt": "2024-01-20T15:30:00.000Z",
    "lastAccessed": "2024-01-20T16:45:00.000Z",
    "container": {
      "containerId": "abc123def456",
      "containerName": "proj-770e8400-python",
      "imageName": "codex-python:latest",
      "status": "running",
      "assignedAt": "2024-01-20T15:30:02.000Z",
      "lastUsed": "2024-01-20T16:45:00.000Z",
      "hostPort": 10045,
      "internalPort": 8000,
      "error": null
    },
    "metadata": {
      "entryCommand": "python main.py",
      "installedPackages": ["flask", "requests"],
      "envVars": {}
    }
  }
}
```

---

### Start Project Container

Start or resume a project's container.

```http
POST /api/projects/:projectId/start
```

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/projects/770e8400.../start \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "message": "Container started",
  "containerId": "abc123def456",
  "status": "running",
  "hostPort": 10045
}
```

---

### Pause Project Container

Pause a running container (quick resume).

```http
POST /api/projects/:projectId/pause
```

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/projects/770e8400.../pause \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "message": "Container paused",
  "status": "paused"
}
```

---

### Stop Project Container

Stop a container (releases resources).

```http
POST /api/projects/:projectId/stop
```

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/projects/770e8400.../stop \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "message": "Container stopped",
  "status": "stopped"
}
```

---

### Delete Project

Delete a project and its container.

```http
DELETE /api/projects/:projectId
```

**Example Request:**

```bash
curl -X DELETE http://localhost:3000/api/projects/770e8400... \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "message": "Project deleted successfully"
}
```

**Note:** This permanently deletes all project files.

---

### Download Project

Streams the project directory as a gzip tarball. Requires project membership.
`node_modules`, `.next`, `.git`, `__pycache__`, `venv`, `.venv`, `dist`, `build` and `target` are excluded.

```http
GET /api/projects/:projectId/download
```

**Example Request:**

```bash
curl -OJ http://localhost:3000/api/projects/770e8400.../download \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):** binary body with

```http
Content-Type: application/gzip
Content-Disposition: attachment; filename="<project name>.tar.gz"
```

Characters outside `[A-Za-z0-9._-]` in the project name are replaced with `_`.

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 403 | No access to this project | Caller is not in the project's team |
| 404 | Project files not found | The project has no directory on disk yet |

---

## File APIs

All file endpoints require authentication and project access.

### Get File Tree

Get the directory structure of a project.

```http
GET /api/files/:projectId/tree
```

**Example Request:**

```bash
curl http://localhost:3000/api/files/770e8400.../tree \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "tree": {
    "name": "/",
    "type": "directory",
    "path": "/",
    "children": [
      {
        "name": "main.py",
        "type": "file",
        "path": "/main.py",
        "size": 1234,
        "extension": "py"
      },
      {
        "name": "src",
        "type": "directory",
        "path": "/src",
        "children": [
          {
            "name": "utils.py",
            "type": "file",
            "path": "/src/utils.py",
            "size": 567,
            "extension": "py"
          }
        ]
      },
      {
        "name": "requirements.txt",
        "type": "file",
        "path": "/requirements.txt",
        "size": 45,
        "extension": "txt"
      }
    ]
  }
}
```

---

### Read File

Read the contents of a file.

```http
GET /api/files/:projectId/read
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| filepath | string | Yes | Path to the file |

**Example Request:**

```bash
curl "http://localhost:3000/api/files/770e8400.../read?filepath=main.py" \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "filepath": "main.py",
  "content": "from flask import Flask\n\napp = Flask(__name__)\n\n@app.route('/')\ndef hello():\n    return 'Hello, World!'\n",
  "size": 123
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Cannot read directory | Path points to a directory |
| 403 | Access denied | Path traversal attempt |
| 404 | File not found | File doesn't exist |
| 413 | File too large | File exceeds 10MB limit |

---

### Write File

Write content to a file. Requires file lock (via WebSocket).

```http
POST /api/files/:projectId/write
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| filepath | string | Yes | Path to the file |
| content | string | Yes | File content |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/files/770e8400.../write \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "filepath": "main.py",
    "content": "print(\"Hello, World!\")"
  }'
```

**Success Response (200 OK):**

```json
{
  "message": "File written successfully",
  "filepath": "main.py",
  "size": 24
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 403 | Access denied | Path traversal attempt |
| 413 | Content too large | Content exceeds 10MB |
| 423 | File not locked | Must acquire lock first |

---

### Create File or Directory

Create a new file or directory.

```http
POST /api/files/:projectId/create
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| filepath | string | Yes | Path to create |
| type | string | Yes | "file" or "directory" |
| content | string | No | Initial file content (files only) |

**Example Request:**

```bash
# Create a file
curl -X POST http://localhost:3000/api/files/770e8400.../create \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "filepath": "src/utils.py",
    "type": "file",
    "content": "# Utility functions\n"
  }'

# Create a directory
curl -X POST http://localhost:3000/api/files/770e8400.../create \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "filepath": "tests",
    "type": "directory"
  }'
```

**Success Response (201 Created):**

```json
{
  "message": "File created successfully",
  "path": "src/utils.py",
  "type": "file",
  "size": 20
}
```

**Error Responses:**

| Status | Error | Description |
|--------|-------|-------------|
| 400 | Invalid type | Type must be "file" or "directory" |
| 409 | Already exists | Path already exists |

---

### Delete File or Directory

Delete a file or directory.

```http
DELETE /api/files/:projectId/delete
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| filepath | string | Yes | Path to delete |

**Example Request:**

```bash
curl -X DELETE http://localhost:3000/api/files/770e8400.../delete \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "filepath": "src/old_file.py"
  }'
```

**Success Response (200 OK):**

```json
{
  "message": "Deleted successfully",
  "path": "src/old_file.py",
  "type": "file"
}
```

---

### Rename/Move File or Directory

Rename or move a file/directory.

```http
POST /api/files/:projectId/rename
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| oldPath | string | Yes | Current path |
| newPath | string | Yes | New path |

**Example Request:**

```bash
curl -X POST http://localhost:3000/api/files/770e8400.../rename \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{
    "oldPath": "utils.py",
    "newPath": "src/utils.py"
  }'
```

**Success Response (200 OK):**

```json
{
  "message": "Renamed successfully",
  "oldPath": "utils.py",
  "newPath": "src/utils.py"
}
```

---

## Container APIs

Administrative endpoints for container management.

### Get Pool Status

View container pool statistics.

```http
GET /api/containers/pool
```

**Example Request:**

```bash
curl http://localhost:3000/api/containers/pool \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "stats": {
    "python": {
      "available": 3,
      "target": 3,
      "inUse": 5
    },
    "nodejs": {
      "available": 2,
      "target": 3,
      "inUse": 8
    },
    "nextjs": {
      "available": 3,
      "target": 3,
      "inUse": 2
    }
  },
  "containers": [
    {
      "containerId": "pool-python-abc123",
      "type": "python",
      "status": "available",
      "hostPort": 10050,
      "createdAt": "2024-01-20T10:00:00.000Z"
    }
  ],
  "config": {
    "poolSizes": {
      "python": 3,
      "nodejs": 3,
      "nextjs": 3
    },
    "supportedTypes": ["python", "nodejs", "nextjs"]
  }
}
```

---

### Refill Pool

Manually trigger pool refill.

```http
POST /api/containers/pool/refill
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| type | string | No | Specific type to refill (omit for all) |

**Example Request:**

```bash
# Refill all pools
curl -X POST http://localhost:3000/api/containers/pool/refill \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."

# Refill only Python pool
curl -X POST http://localhost:3000/api/containers/pool/refill \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..." \
  -H "Content-Type: application/json" \
  -d '{"type": "python"}'
```

---

### Get Container Stats

Get metrics for a specific container.

```http
GET /api/containers/:containerId/stats
```

**Example Request:**

```bash
curl http://localhost:3000/api/containers/abc123def456/stats \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "containerId": "abc123def456",
  "metrics": {
    "cpu": {
      "usage": 12.5,
      "limit": 100
    },
    "memory": {
      "usage": 134217728,
      "limit": 536870912,
      "percentage": 25
    },
    "network": {
      "rx_bytes": 1024000,
      "tx_bytes": 512000
    }
  },
  "health": {
    "status": "healthy",
    "lastCheck": "2024-01-20T16:45:00.000Z"
  },
  "ports": {
    "10045": 8000
  }
}
```

---

## Readiness

Public probe for load balancers / orchestrators. MongoDB is required; Docker is reported but does not affect the status code.

```http
GET /ready
```

**Responses:**

```json
{ "status": "ready", "checks": { "database": true, "docker": true } }
```

`200` when the database answers a ping, otherwise `503` with `"status": "not-ready"`.

---

## WebRTC APIs

### Get ICE Servers

Returns the STUN/TURN servers the client should pass to `RTCPeerConnection` for the
in-project call. Requires authentication.

```http
GET /api/rtc/ice-servers
```

**Example Request:**

```bash
curl http://localhost:3000/api/rtc/ice-servers \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIs..."
```

**Success Response (200 OK):**

```json
{
  "iceServers": [
    { "urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    {
      "urls": ["turn:turn.example.com:3478"],
      "username": "1735689600:USER_ID",
      "credential": "base64-hmac-sha1"
    }
  ],
  "ttl": 3600
}
```

- The STUN entry is always present (`STUN_URLS`, or public defaults when unset).
- The TURN entry is only present when `TURN_URLS` is configured together with either
  `TURN_SECRET` (coturn `use-auth-secret`: time-limited credentials valid for `ttl`
  seconds, `TURN_CREDENTIAL_TTL_SECONDS`) or static `TURN_USERNAME` + `TURN_CREDENTIAL`.

---

## Team Chat

Persistent chat, one conversation per project. Messages are sent over Socket.io; history is
available over both Socket.io and REST. Socket events require the socket to have joined the
project with `join-project` first, otherwise the ack is
`{ "success": false, "error": "Join a project first" }`. The server takes the author and the
project from the authenticated socket, never from the payload.

**Message:**

```json
{
  "messageId": "uuid",
  "projectId": "uuid",
  "userId": "uuid",
  "username": "alice",
  "text": "hello team",
  "createdAt": "2026-01-01T12:00:00.000Z",
  "clientId": "optional, echoed from chat-send"
}
```

### Socket events

| Direction | Event | Payload | Ack / notes |
|-----------|-------|---------|-------------|
| Client → Server | `chat-send` | `{ text, clientId? }` | `{ success: true, message }` or `{ success: false, error, code? }`. `text` is trimmed and must be 1-2000 characters (`code: "VALIDATION_ERROR"`). `clientId` (string, ≤ 64 chars) is echoed back for optimistic-UI reconciliation. Limited to 10 messages per 10 s per socket (`code: "RATE_LIMITED"`). |
| Server → Client | `chat-message` | `Message` | Sent to everyone in the project room, including the sender. |
| Client → Server | `chat-history` | `{ before?, limit? }` | `{ success: true, messages, hasMore }` or `{ success: false, error }`. `before` is the ISO `createdAt` of the oldest message already loaded; `limit` is clamped to 1-100 (default 50). `messages` are ordered oldest → newest. |
| Client → Server | `chat-typing` | `{ isTyping: boolean }` | No ack. |
| Server → Client | `chat-user-typing` | `{ userId, username, isTyping }` | Sent to the other sockets in the project room. Not cleared on disconnect — clients should time the indicator out. |
| Server → Client | `chat-message-deleted` | `{ messageId }` | Sent to the project room after a REST delete. |

### Get Chat History

Requires authentication and membership of the project's team (403 otherwise).

```http
GET /api/chat/:projectId/messages?before=<ISO createdAt>&limit=<1-100>
```

**Success Response (200 OK):**

```json
{ "messages": [ /* Message[], oldest → newest */ ], "hasMore": true }
```

Page backwards by passing the `createdAt` of the first (oldest) returned message as `before`
until `hasMore` is `false`. An unparseable `before` returns 400.

### Delete Chat Message

Allowed for the message's author and for owners/admins of the project's team.

```http
DELETE /api/chat/:projectId/messages/:messageId
```

**Success Response (200 OK):** `{ "message": "Message deleted" }` — and `chat-message-deleted`
is broadcast to the project room.

**Errors:** 403 (not the author or a team admin, or no access to the project), 404 (`Message not found`).

Deleting a project deletes its chat messages.

---

## WebSocket Events

Connect to the WebSocket server for real-time features.

### Connection

```javascript
import io from 'socket.io-client';

const socket = io('http://localhost:3000', {
  auth: {
    token: 'eyJhbGciOiJIUzI1NiIs...'
  }
});

socket.on('connect', () => {
  console.log('Connected');
});

socket.on('connect_error', (error) => {
  console.error('Connection failed:', error.message);
});
```

---

### Client → Server Events

#### join-project

Join a project room for real-time collaboration.

```javascript
socket.emit('join-project', {
  teamId: '660e8400-e29b-41d4-a716-446655440001',
  projectId: '770e8400-e29b-41d4-a716-446655440001'
});

// Response
socket.on('joined-project', (data) => {
  console.log('Joined:', data.projectId);
  console.log('Active locks:', data.locks);
});
```

---

#### open-file

Acquire a lock on a file for editing.

```javascript
socket.emit('open-file', {
  filename: 'main.py',
  projectId: '770e8400-e29b-41d4-a716-446655440001'
});

// Success
socket.on('file-opened', (data) => {
  // { filename, userId, username }
});

// Failure - file already locked
socket.on('file-locked', (data) => {
  // { filename, lockedBy, message }
});
```

---

#### close-file

Release a file lock.

```javascript
socket.emit('close-file', {
  filename: 'main.py'
});

// Broadcast to room
socket.on('file-closed', (data) => {
  // { filename, userId }
});
```

---

#### file-edit

Broadcast file changes to other users.

```javascript
socket.emit('file-edit', {
  filename: 'main.py',
  content: 'print("Hello")',
  diff: { /* optional operational transform diff */ }
});

// Others receive
socket.on('file-update', (data) => {
  // { filename, content, diff, userId }
});
```

---

#### save-file

Save file to disk via WebSocket.

```javascript
socket.emit('save-file', {
  path: 'main.py',
  content: 'print("Hello, World!")'
});

// Success
socket.on('save-file-success', (data) => {
  // { path, size }
});

// Broadcast to room
socket.on('file-saved', (data) => {
  // { path, savedBy, username, timestamp }
});
```

---

#### create-file

Create a new file or directory.

```javascript
socket.emit('create-file', {
  path: 'src/utils.py',
  type: 'file',  // or 'directory'
  content: '# Utils'
});

// Success
socket.on('create-file-success', (data) => {
  // { path, type, size }
});

// Broadcast to room
socket.on('file-created', (data) => {
  // { path, type, createdBy, username, timestamp }
});
```

---

#### delete-file

Delete a file or directory.

```javascript
socket.emit('delete-file', {
  path: 'src/old.py'
});

// Success
socket.on('delete-file-success', (data) => {
  // { path, type }
});

// Broadcast to room
socket.on('file-deleted', (data) => {
  // { path, type, deletedBy, username, timestamp }
});
```

---

#### rename-file

Rename or move a file/directory.

```javascript
socket.emit('rename-file', {
  oldPath: 'utils.py',
  newPath: 'src/utils.py'
});

// Success
socket.on('rename-file-success', (data) => {
  // { oldPath, newPath }
});

// Broadcast to room
socket.on('file-renamed', (data) => {
  // { oldPath, newPath, renamedBy, username, timestamp }
});
```

---

#### execute-command

Execute a command in the project's container.

```javascript
socket.emit('execute-command', {
  command: 'python main.py'
});

// Receive result
socket.on('command-result', (data) => {
  // { stdout, stderr, exitCode }
});

// Stream output
socket.on('terminal-output', (data) => {
  // { type: 'stdout' | 'stderr', data: string }
});
```

---

#### get-file-tree

Request the file tree.

```javascript
socket.emit('get-file-tree', {
  projectId: '770e8400-e29b-41d4-a716-446655440001'
});

socket.on('file-tree', (data) => {
  // { projectId, tree: FileTreeNode, timestamp }
});
```

---

#### cursor-position

Broadcast cursor position for collaborative editing.

```javascript
socket.emit('cursor-position', {
  filename: 'main.py',
  line: 10,
  column: 15,
  selection: {
    startLine: 10,
    startColumn: 5,
    endLine: 10,
    endColumn: 15
  }
});

// Others receive
socket.on('user-cursor', (data) => {
  // { userId, username, filename, line, column, selection, timestamp }
});
```

---

#### typing

Broadcast typing indicator.

```javascript
socket.emit('typing', {
  filename: 'main.py',
  isTyping: true
});

// Others receive
socket.on('user-typing', (data) => {
  // { userId, username, filename, isTyping, timestamp }
});
```

---

#### start-container

Start or resume the project's container.

```javascript
socket.emit('start-container', {
  projectId: '770e8400-e29b-41d4-a716-446655440001'
});

socket.on('container-status', (data) => {
  // { projectId, containerId, status, hostPort, internalPort }
});

socket.on('container-logs', (data) => {
  // { timestamp, level, message }
});
```

---

### Server → Client Events (Broadcasts)

| Event | Payload | Description |
|-------|---------|-------------|
| `user-joined` | `{ userId, username }` | User joined the project |
| `user-left` | `{ userId }` | User left the project |
| `file-opened` | `{ filename, userId, username }` | File was opened for editing |
| `file-closed` | `{ filename, userId }` | File lock was released |
| `file-update` | `{ filename, content, diff, userId }` | File content changed |
| `file-saved` | `{ path, savedBy, username, timestamp }` | File was saved |
| `file-created` | `{ path, type, createdBy, username, timestamp }` | File/dir was created |
| `file-deleted` | `{ path, type, deletedBy, username, timestamp }` | File/dir was deleted |
| `file-renamed` | `{ oldPath, newPath, renamedBy, username, timestamp }` | File/dir was renamed |
| `container-status` | `{ projectId, containerId, status, hostPort }` | Container status changed |
| `terminal-output` | `{ type, data }` | Terminal output stream |
| `active-locks` | `{ locks: FileLock[] }` | Current file locks on join |
| `error` | `{ message }` | Error occurred |

---

## Error Codes

### HTTP Error Codes

| Code | Name | Description |
|------|------|-------------|
| `VALIDATION_ERROR` | 400 | Invalid input parameters |
| `UNAUTHORIZED` | 401 | Invalid or missing authentication |
| `FORBIDDEN` | 403 | Insufficient permissions |
| `NOT_FOUND` | 404 | Resource not found |
| `CONFLICT` | 409 | Resource already exists |
| `PAYLOAD_TOO_LARGE` | 413 | File or content too large |
| `LOCKED` | 423 | Resource is locked by another user |
| `TOO_MANY_REQUESTS` | 429 | Rate limit exceeded |
| `INTERNAL_ERROR` | 500 | Server error |
| `INSUFFICIENT_STORAGE` | 507 | Disk space exhausted |

### Socket Error Format

```javascript
socket.on('error', (data) => {
  console.error(data.message);
});

socket.on('file-error', (data) => {
  // { operation: 'create' | 'read' | 'save' | 'delete' | 'rename',
  //   path: string,
  //   message: string }
});

socket.on('container-error', (data) => {
  // { projectId, error: string }
});
```

---

## Rate Limiting

### Limits

| Endpoint Type | Limit | Window |
|---------------|-------|--------|
| Authentication | 10 requests | 15 minutes |
| API Endpoints | 1000 requests | 1 hour |
| WebSocket Events | 100 events | 1 minute |

### Response Headers

```http
X-RateLimit-Limit: 1000
X-RateLimit-Remaining: 950
X-RateLimit-Reset: 1705769400
```

### Rate Limit Exceeded Response

```json
// HTTP 429 Too Many Requests
{
  "error": "Too many requests",
  "retryAfter": 3600
}
```

---

## SDKs & Examples

### TypeScript/JavaScript

```typescript
// Complete TypeScript client example
import axios, { AxiosInstance } from 'axios';
import io, { Socket } from 'socket.io-client';

class CodeXClient {
  private api: AxiosInstance;
  private socket: Socket | null = null;
  private token: string | null = null;

  constructor(baseURL: string) {
    this.api = axios.create({ baseURL, timeout: 30000 });
    
    this.api.interceptors.request.use((config) => {
      if (this.token) {
        config.headers.Authorization = `Bearer ${this.token}`;
      }
      return config;
    });
  }

  // Authentication
  async login(email: string, password: string) {
    const { data } = await this.api.post('/api/auth/login', { email, password });
    this.token = data.token;
    return data;
  }

  async register(email: string, username: string, password: string) {
    const { data } = await this.api.post('/api/auth/register', { 
      email, username, password 
    });
    this.token = data.token;
    return data;
  }

  // Teams
  async getTeams() {
    const { data } = await this.api.get('/api/teams');
    return data.teams;
  }

  async createTeam(name: string) {
    const { data } = await this.api.post('/api/teams', { name });
    return data.team;
  }

  // Projects
  async getProjects(teamId?: string) {
    const { data } = await this.api.get('/api/projects', { 
      params: teamId ? { teamId } : {} 
    });
    return data.projects;
  }

  async createProject(name: string, teamId: string, type: string = 'nodejs') {
    const { data } = await this.api.post('/api/projects', { name, teamId, type });
    return data.project;
  }

  // Files
  async getFileTree(projectId: string) {
    const { data } = await this.api.get(`/api/files/${projectId}/tree`);
    return data.tree;
  }

  async readFile(projectId: string, filepath: string) {
    const { data } = await this.api.get(`/api/files/${projectId}/read`, {
      params: { filepath }
    });
    return data;
  }

  async writeFile(projectId: string, filepath: string, content: string) {
    const { data } = await this.api.post(`/api/files/${projectId}/write`, {
      filepath, content
    });
    return data;
  }

  // WebSocket
  connectSocket() {
    if (!this.token) throw new Error('Not authenticated');
    
    this.socket = io(this.api.defaults.baseURL!, {
      auth: { token: this.token }
    });
    
    return this.socket;
  }

  joinProject(teamId: string, projectId: string) {
    if (!this.socket) throw new Error('Socket not connected');
    this.socket.emit('join-project', { teamId, projectId });
  }

  openFile(filename: string, projectId: string) {
    if (!this.socket) throw new Error('Socket not connected');
    this.socket.emit('open-file', { filename, projectId });
  }

  editFile(filename: string, content: string) {
    if (!this.socket) throw new Error('Socket not connected');
    this.socket.emit('file-edit', { filename, content });
  }

  executeCommand(command: string) {
    if (!this.socket) throw new Error('Socket not connected');
    this.socket.emit('execute-command', { command });
  }
}

// Usage
const client = new CodeXClient('http://localhost:3000');

async function main() {
  // Login
  await client.login('john@example.com', 'password123');
  
  // Get teams
  const teams = await client.getTeams();
  console.log('Teams:', teams);
  
  // Create project
  const project = await client.createProject('My API', teams[0].teamId, 'python');
  console.log('Created project:', project.projectId);
  
  // Connect WebSocket
  const socket = client.connectSocket();
  
  socket.on('connect', () => {
    // Join project
    client.joinProject(teams[0].teamId, project.projectId);
  });
  
  socket.on('joined-project', () => {
    // Open file
    client.openFile('main.py', project.projectId);
  });
  
  socket.on('file-opened', () => {
    // Edit file
    client.editFile('main.py', 'print("Hello!")');
  });
  
  socket.on('terminal-output', (data) => {
    console.log(data.type + ':', data.data);
  });
}

main().catch(console.error);
```

### cURL Examples

```bash
# Register
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"john@example.com","username":"john","password":"pass123"}'

# Login and save token
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"john@example.com","password":"pass123"}' | jq -r '.token')

# Create team
curl -X POST http://localhost:3000/api/teams \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"My Team"}'

# Create project
curl -X POST http://localhost:3000/api/projects \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"My API","teamId":"TEAM_ID","type":"python"}'

# Get file tree
curl http://localhost:3000/api/files/PROJECT_ID/tree \
  -H "Authorization: Bearer $TOKEN"

# Read file
curl "http://localhost:3000/api/files/PROJECT_ID/read?filepath=main.py" \
  -H "Authorization: Bearer $TOKEN"

# Write file
curl -X POST http://localhost:3000/api/files/PROJECT_ID/write \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"filepath":"main.py","content":"print(\"Hello\")"}'
```

### Python Example

```python
import requests
import socketio

class CodeXClient:
    def __init__(self, base_url: str):
        self.base_url = base_url
        self.token = None
        self.sio = socketio.Client()
        
    def login(self, email: str, password: str):
        response = requests.post(
            f"{self.base_url}/api/auth/login",
            json={"email": email, "password": password}
        )
        data = response.json()
        self.token = data["token"]
        return data
    
    def _headers(self):
        return {"Authorization": f"Bearer {self.token}"}
    
    def get_teams(self):
        response = requests.get(
            f"{self.base_url}/api/teams",
            headers=self._headers()
        )
        return response.json()["teams"]
    
    def create_project(self, name: str, team_id: str, project_type: str = "python"):
        response = requests.post(
            f"{self.base_url}/api/projects",
            headers=self._headers(),
            json={"name": name, "teamId": team_id, "type": project_type}
        )
        return response.json()["project"]
    
    def read_file(self, project_id: str, filepath: str):
        response = requests.get(
            f"{self.base_url}/api/files/{project_id}/read",
            headers=self._headers(),
            params={"filepath": filepath}
        )
        return response.json()
    
    def connect_socket(self):
        self.sio.connect(
            self.base_url,
            auth={"token": self.token}
        )
        return self.sio

# Usage
client = CodeXClient("http://localhost:3000")
client.login("john@example.com", "password123")

teams = client.get_teams()
project = client.create_project("My API", teams[0]["teamId"], "python")

sio = client.connect_socket()

@sio.on("joined-project")
def on_joined(data):
    print(f"Joined project: {data}")

@sio.on("terminal-output")
def on_output(data):
    print(f"{data['type']}: {data['data']}")

sio.emit("join-project", {
    "teamId": teams[0]["teamId"],
    "projectId": project["projectId"]
})

sio.wait()
```

---

## Postman Collection

Import the `CodeX-API-Collection.json` file from the repository root for a complete Postman collection with all endpoints pre-configured.

### Collection Variables

| Variable | Description |
|----------|-------------|
| `baseUrl` | API base URL (default: http://localhost:3000) |
| `token` | JWT token (auto-set after login) |
| `teamId` | Current team ID |
| `projectId` | Current project ID |

---

## Changelog

### v1.0.0 (Current)

- Initial release
- Authentication (register, login, me)
- Team management (CRUD, members)
- Project management (CRUD, container lifecycle)
- File operations (read, write, create, delete, rename)
- WebSocket real-time collaboration
- Container pool management
- Terminal execution
