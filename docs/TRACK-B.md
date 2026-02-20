# Track B — Real-Time Editor, Terminal & Collaboration

> **Copilot Prompt for Developer B.** This is a self-contained, step-by-step guide to implement
> Socket.IO integration in the project page, file tree, real-time code editing, multi-cursor
> collaboration, terminal I/O, container management, and all WebSocket event wiring for the
> CodeX frontend. This track has **zero dependency** on Track A (Auth & Dashboard).
>
> Execute the **Shared Foundation** tasks first (or confirm they're already done), then proceed
> through tasks **B-1 to B-11** in order.

---

## Table of Contents

1. [Codebase Context](#codebase-context)
2. [Shared Foundation (Must Be Done First)](#shared-foundation)
3. [Track B Tasks (B-1 → B-11)](#track-b-tasks)
4. [Files Summary](#files-track-b-createsmodifies--summary)
5. [Testing This Track Independently](#testing-this-track-independently)
6. [Integration Contract](#integration-contract)

---

## Codebase Context

### Repository Layout

```
CodeX/
├── backend/                          # Express + Socket.IO + MongoDB + Docker
│   ├── src/
│   │   ├── server.js                 # Entry: Express routes + Socket.IO init
│   │   ├── routes/                   # REST API (auth, teams, projects, files, containers)
│   │   ├── sockets/index.js          # All WebSocket event handlers (898 lines)
│   │   ├── services/                 # containerService, fileService, terminalService, projectService
│   │   ├── middleware/               # auth.js (JWT), teamAuth.js (role guards)
│   │   └── models/index.js           # MongoDB native driver Models class
│   └── docs/API_REFERENCE.md
│
└── frontend/                         # Next.js 15 (App Router) + pnpm workspaces
    ├── src/                          # Main Next.js app (workspace name: "client")
    │   ├── app/
    │   │   ├── (home)/page.tsx       # Landing page (Track A scope)
    │   │   ├── project/[projectId]/  # Editor workspace — all socket code is TODO stubs
    │   │   ├── api/status/route.ts   # Proxies backend /health
    │   │   └── api/github/token/     # GitHub OAuth token exchange
    │   ├── components/
    │   │   ├── code-editor/          # Monaco editor wrapper + services
    │   │   ├── terminal/             # Terminal output display
    │   │   ├── notepad/              # MDXEditor markdown notepad
    │   │   ├── run-button/           # Code execution trigger
    │   │   ├── status-bar/           # Bottom status bar
    │   │   ├── latency-test/         # HTTP + WebSocket latency tester
    │   │   ├── live-preview/         # Sandpack live preview
    │   │   └── ui/                   # shadcn/ui primitives
    │   ├── lib/
    │   │   ├── constants.ts          # API_BASE_URL, WS_URL, etc.
    │   │   ├── utils.ts              # cn(), parseError(), color utils (missing generateColor)
    │   │   └── github.ts             # GitHub OAuth helpers
    │   └── hooks/                    # useMediaQuery, useThemeColor
    └── packages/types/               # Shared types (@codex/types)
        ├── user.ts                   # User { id, username }
        ├── terminal.ts               # ExecutionResult, ExecutionResultType
        ├── operation.ts              # EditOp, Cursor tuples
        └── message.ts               # OLD room-based enums — MUST BE REPLACED
```

### Backend API Endpoints (Track B Scope)

| Area | Method | Endpoint | Auth | Key Fields |
|------|--------|----------|------|------------|
| **Projects** | `GET` | `/api/projects/:projectId` | JWT+Access | → `{ project }` (need `teamId` for socket join) |
| **Projects** | `POST` | `/api/projects/:projectId/container/exec` | JWT+Access | `{ command }` → `{ code, stdout, stderr }` |
| **Projects** | `GET` | `/api/projects/:projectId/container` | JWT+Access | → `{ container }` |
| **Projects** | `POST` | `/api/projects/:projectId/container/start` | JWT+Access | → `{ container }` |
| **Projects** | `POST` | `/api/projects/:projectId/container/stop` | JWT+Access | `{ pause?: boolean }` |
| **Files** | `GET` | `/api/files/:projectId/tree` | JWT+Access | → `{ tree[] }` |
| **Files** | `GET` | `/api/files/:projectId/read?filepath=...` | JWT+Access | → `{ content, size }` |
| **Files** | `POST` | `/api/files/:projectId/write` | JWT+Access | `{ filepath, content }` |
| **Files** | `POST` | `/api/files/:projectId/create` | JWT+Access | `{ filepath, type, content? }` |
| **Files** | `DELETE` | `/api/files/:projectId/delete?filepath=...` | JWT+Access | |
| **Health** | `GET` | `/health` | No | → `{ status, uptime, system }` |

### Backend WebSocket Events (Socket.IO) — Complete Reference

**Connection:** `io(WS_URL, { auth: { token: jwt } })`

Socket auth: backend reads `socket.handshake.auth.token`, verifies JWT, sets `socket.userId` and `socket.username`.

Room model: `${teamId}-${projectId}` — you must emit `join-project` with both IDs to enter a room.

| Direction | Event | Payload |
|-----------|-------|---------|
| **C→S** | `join-project` | `{ teamId, projectId }` |
| **S→C** | `joined-project` | `{ message, projectId, teamId }` |
| **S→C** | `active-locks` | `{ locks: FileLock[] }` |
| **S→C** | `user-joined` | `{ userId, username }` |
| **S→C** | `user-left` | `{ userId, username }` |
| **C→S** | `open-file` | `{ filename, projectId }` |
| **S→C** | `file-opened` | `{ filename, userId, username }` |
| **S→C** | `file-locked` | `{ filename, lockedBy, message }` |
| **C→S** | `close-file` | `{ filename }` |
| **S→C** | `file-closed` | `{ filename, userId }` |
| **C→S** | `file-edit` | `{ filename, content, diff }` |
| **S→C** | `file-update` | `{ filename, content, diff, userId }` |
| **C→S** | `get-file-tree` | `{ projectId? }` |
| **S→C** | `file-tree` | `{ projectId, tree[], timestamp }` |
| **C→S** | `read-file` | `{ path }` |
| **S→C** | `file-content` | `{ path, content, encoding, size, mimeType }` |
| **C→S** | `save-file` | `{ path, content }` |
| **S→C** | `file-saved` | `{ path, size, savedBy, username, timestamp }` |
| **S→C** | `save-file-success` | result object |
| **C→S** | `create-file` | `{ path, type?, content? }` |
| **S→C** | `file-created` | `{ path, type, size, createdBy, username, timestamp }` |
| **S→C** | `create-file-success` | result object |
| **C→S** | `delete-file` | `{ path }` |
| **S→C** | `file-deleted` | `{ path, type, deletedBy, username, timestamp }` |
| **S→C** | `delete-file-success` | result object |
| **C→S** | `rename-file` | `{ oldPath, newPath }` |
| **S→C** | `file-renamed` | `{ oldPath, newPath, renamedBy, username, timestamp }` |
| **S→C** | `rename-file-success` | result object |
| **S→C** | `file-error` | `{ operation, path, message }` |
| **C→S** | `cursor-position` | `{ filename, line, column, selection }` |
| **S→C** | `user-cursor` | `{ userId, username, filename, line, column, selection, timestamp }` |
| **C→S** | `typing` | `{ filename, isTyping }` |
| **S→C** | `user-typing` | `{ userId, username, filename, isTyping, timestamp }` |
| **C→S** | `execute-command` | `{ command }` |
| **S→C** | `command-result` | `{ stdout, stderr, exitCode }` |
| **S→C** | `terminal-output` | `{ type: 'stdout'\|'stderr', data }` |
| **C→S** | `start-terminal` | `{}` |
| **S→C** | `terminal-started` | `{ message }` |
| **C→S** | `start-container` | `{ projectId? }` |
| **C→S** | `stop-container` | `{ projectId?, pause? }` |
| **C→S** | `get-container-status` | `{ projectId? }` |
| **S→C** | `container-status` | `{ projectId, containerId?, status, hostPort?, internalPort? }` |
| **S→C** | `container-logs` | `{ timestamp, level, message }` |
| **S→C** | `container-error` | `{ projectId, error }` |
| **C→S** | `container-exec` | `{ command, projectId? }` |
| **S→C** | `container-exec-result` | `{ projectId, command, code, stdout, stderr }` |
| **S→C** | `error` | `{ message }` |

### Current Frontend State

- **No state management library** — all state is local `useState`/`useRef`
- **No socket connection** — all WebSocket code is commented-out TODO stubs
- **Missing `generateColor`** — imported by `cursor-service.ts` and `avatar/utils.ts` but not exported from `lib/utils.ts`
- **Old message enums** — `packages/types/message.ts` has the old room-based protocol (single-char codes); unused but must be replaced
- **`socket.io-client` already installed** in `src/package.json`
- **Existing UI shell** is fully functional: Monaco editor, terminal panel, notepad, live preview, toolbar, settings. All panels work with local state; they just need real data.
- **Cursor service** (`code-editor/service/cursor-service.ts`): `updateCursor()` and `removeCursor()` are **already implemented** — they create Monaco editor decorations. They just need socket data fed into them.
- **Editor service** (`code-editor/service/editor-service.ts`): `handleOnMount` and `handleOnChange` exist with TODO stubs for socket emission.
- **Project page** (`app/project/[projectId]/page.tsx`): 370-line client component. Has full `ResizablePanelGroup` layout. All socket code is commented-out TODOs.

---

## Shared Foundation

> **IMPORTANT:** These 6 steps create the shared infrastructure that both tracks depend on.
> Either developer can do these, or split them. They MUST be merged before either track
> begins its work. The shared foundation touches files that neither track modifies afterwards.
>
> If Developer A has already completed these, skip to [Track B Tasks](#track-b-tasks).

### SF-1: Fix Missing `generateColor` Export

**File:** `frontend/src/lib/utils.ts`

**Problem:** `cursor-service.ts` and `avatar/utils.ts` import `generateColor` from `@/lib/utils` but the function doesn't exist.

**Action:** Add this exported function at the end of `frontend/src/lib/utils.ts`:

```typescript
/**
 * Generate consistent background and text colors for a user ID.
 * Used by cursor decorations and avatar components.
 */
export const generateColor = (userId: string): { backgroundColor: string; color: string } => {
  const backgroundColor = getBackgroundColor(userId);
  const color = getTextColor(backgroundColor);
  return { backgroundColor, color };
};
```

### SF-2: Replace Old Message Enums

**File:** `frontend/packages/types/message.ts`

**Action:** Delete the entire contents and replace with the new backend's Socket.IO event types:

```typescript
/**
 * Socket.IO event name constants for backend WebSocket communication.
 *
 * These match the event names in backend/src/sockets/index.js exactly.
 */

// ── Client → Server Events ───────────────────────────────────────────
export const SocketEvents = {
  // Project
  JOIN_PROJECT: 'join-project',
  
  // File locking
  OPEN_FILE: 'open-file',
  CLOSE_FILE: 'close-file',
  
  // File editing
  FILE_EDIT: 'file-edit',
  
  // File CRUD
  GET_FILE_TREE: 'get-file-tree',
  READ_FILE: 'read-file',
  SAVE_FILE: 'save-file',
  CREATE_FILE: 'create-file',
  DELETE_FILE: 'delete-file',
  RENAME_FILE: 'rename-file',
  
  // Collaboration
  CURSOR_POSITION: 'cursor-position',
  TYPING: 'typing',
  
  // Terminal
  START_TERMINAL: 'start-terminal',
  EXECUTE_COMMAND: 'execute-command',
  CONTAINER_EXEC: 'container-exec',
  
  // Container
  START_CONTAINER: 'start-container',
  STOP_CONTAINER: 'stop-container',
  GET_CONTAINER_STATUS: 'get-container-status',
} as const;

// ── Server → Client Events ──────────────────────────────────────────
export const ServerEvents = {
  // Project
  JOINED_PROJECT: 'joined-project',
  ACTIVE_LOCKS: 'active-locks',
  USER_JOINED: 'user-joined',
  USER_LEFT: 'user-left',
  
  // File locking
  FILE_OPENED: 'file-opened',
  FILE_LOCKED: 'file-locked',
  FILE_CLOSED: 'file-closed',
  
  // File editing
  FILE_UPDATE: 'file-update',
  
  // File CRUD responses
  FILE_TREE: 'file-tree',
  FILE_CONTENT: 'file-content',
  FILE_CREATED: 'file-created',
  FILE_SAVED: 'file-saved',
  FILE_DELETED: 'file-deleted',
  FILE_RENAMED: 'file-renamed',
  FILE_ERROR: 'file-error',
  CREATE_FILE_SUCCESS: 'create-file-success',
  SAVE_FILE_SUCCESS: 'save-file-success',
  DELETE_FILE_SUCCESS: 'delete-file-success',
  RENAME_FILE_SUCCESS: 'rename-file-success',
  
  // Collaboration
  USER_CURSOR: 'user-cursor',
  USER_TYPING: 'user-typing',
  
  // Terminal
  TERMINAL_STARTED: 'terminal-started',
  TERMINAL_OUTPUT: 'terminal-output',
  COMMAND_RESULT: 'command-result',
  
  // Container
  CONTAINER_STATUS: 'container-status',
  CONTAINER_LOGS: 'container-logs',
  CONTAINER_ERROR: 'container-error',
  CONTAINER_EXEC_RESULT: 'container-exec-result',
  
  // Generic
  ERROR: 'error',
} as const;
```

### SF-3: Update `@codex/types/user.ts`

**File:** `frontend/packages/types/user.ts`

**Action:** Extend the User type to match the backend's user shape. Keep backward compatibility with `id`:

```typescript
/**
 * User types matching backend /api/auth responses.
 */
export interface User {
  /** Backend uses `userId`; aliased as `id` for backward compat */
  id: string;
  userId?: string;
  username: string;
  email?: string;
  createdAt?: string;
  lastLogin?: string;
}

/** Login request body for POST /api/auth/login */
export interface LoginRequest {
  email: string;
  password: string;
}

/** Registration request body for POST /api/auth/register */
export interface RegisterRequest {
  email: string;
  username: string;
  password: string;
}

/** Response shape from POST /api/auth/login and /api/auth/register */
export interface AuthResponse {
  message: string;
  token: string;
  user: User;
}
```

### SF-4: Create API Client with JWT Interceptor

**File:** `frontend/src/lib/api-client.ts` (NEW)

This is the shared HTTP client used by both tracks. Create it as a thin wrapper around `fetch` (no new deps needed):

```typescript
/**
 * Shared API client with automatic JWT token management.
 * 
 * - Reads/writes JWT to localStorage under 'codex-token'
 * - Automatically attaches Authorization header
 * - Provides typed request helpers
 */

import { API_BASE_URL } from './constants';

const TOKEN_KEY = 'codex-token';
const USER_KEY = 'codex-user';

// ── Token Management ─────────────────────────────────────────────────

export const getToken = (): string | null => {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
};

export const setToken = (token: string): void => {
  localStorage.setItem(TOKEN_KEY, token);
};

export const removeToken = (): void => {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
};

export const getStoredUser = (): import('@codex/types/user').User | null => {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

export const setStoredUser = (user: import('@codex/types/user').User): void => {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
};

// ── Fetch Wrapper ────────────────────────────────────────────────────

export interface ApiError {
  error: string;
  status: number;
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  // Handle 401 — token expired
  if (res.status === 401) {
    removeToken();
    if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
    throw { error: 'Session expired', status: 401 } satisfies ApiError;
  }

  const data = await res.json();

  if (!res.ok) {
    throw {
      error: data.error || data.message || 'Request failed',
      status: res.status,
    } satisfies ApiError;
  }

  return data as T;
}

// ── Typed Helpers ────────────────────────────────────────────────────

export const api = {
  get: <T>(endpoint: string) => request<T>(endpoint),

  post: <T>(endpoint: string, body?: unknown) =>
    request<T>(endpoint, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    }),

  patch: <T>(endpoint: string, body?: unknown) =>
    request<T>(endpoint, {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    }),

  delete: <T>(endpoint: string) =>
    request<T>(endpoint, { method: 'DELETE' }),
};
```

### SF-5: Create Socket Service Singleton

**File:** `frontend/src/lib/socket.ts` (NEW)

A Socket.IO client singleton. Track B uses the full API extensively.

```typescript
/**
 * Socket.IO client singleton.
 *
 * Usage:
 *   import { getSocket, connectSocket, disconnectSocket } from '@/lib/socket';
 *
 *   // Connect with JWT
 *   const socket = connectSocket(token);
 *
 *   // Get existing instance
 *   const socket = getSocket();
 *
 *   // Disconnect
 *   disconnectSocket();
 */

import { io, Socket } from 'socket.io-client';

import { WS_URL } from './constants';

let socket: Socket | null = null;

export const connectSocket = (token: string): Socket => {
  if (socket?.connected) {
    return socket;
  }

  socket = io(WS_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
  });

  socket.on('connect', () => {
    console.debug('[Socket] Connected:', socket?.id);
  });

  socket.on('connect_error', (err) => {
    console.error('[Socket] Connection error:', err.message);
  });

  socket.on('disconnect', (reason) => {
    console.debug('[Socket] Disconnected:', reason);
  });

  return socket;
};

export const getSocket = (): Socket | null => socket;

export const disconnectSocket = (): void => {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
};
```

### SF-6: Add Auth Type Exports to `@codex/types`

**File:** `frontend/packages/types/package.json`

Ensure all type files are accessible. The package.json should have all exports:

```json
{
  "name": "@codex/types",
  "version": "1.0.0",
  "private": true,
  "exports": {
    "./user": "./user.ts",
    "./terminal": "./terminal.ts",
    "./operation": "./operation.ts",
    "./message": "./message.ts",
    "./pointer": "./pointer.ts",
    "./scroll": "./scroll.ts"
  }
}
```

---

## Track B Tasks

> **Scope:** Socket.IO integration in the project page, file tree, real-time code editing,
> multi-cursor collaboration, terminal I/O, container management, and all WebSocket event wiring.
>
> **Does NOT touch:** `app/(home)/page.tsx`, `app/dashboard/`, `lib/auth-context.tsx`,
> `app/oauth/`, `leave-dialog.tsx`, or `app/layout.tsx`.
>
> **Depends on shared foundation:** `lib/socket.ts`, `lib/api-client.ts`, `@codex/types/message.ts`,
> `@codex/types/user.ts`

### B-1: Create File Tree Component

**File:** `frontend/src/components/file-tree/index.tsx` (NEW)
**File:** `frontend/src/components/file-tree/file-tree-item.tsx` (NEW)
**File:** `frontend/src/components/file-tree/types.ts` (NEW)

The project page currently has NO file tree. Backend provides file tree via both REST (`GET /api/files/:projectId/tree`) and WebSocket (`get-file-tree` → `file-tree`).

**types.ts:**

```typescript
export interface FileTreeNode {
  name: string;
  type: 'file' | 'directory';
  path: string;
  children?: FileTreeNode[];
  size?: number;
  extension?: string;
}

export interface FileLock {
  filename: string;
  lockedBy: string;
  socketId: string;
  timestamp: string;
}
```

**index.tsx — Requirements:**

Props:
- `projectId: string`
- `socket: Socket` (from socket.io-client)
- `onFileSelect: (filepath: string) => void` — called when user clicks a file
- `activeLocks: FileLock[]` — list of current file locks (to show lock icons)
- `currentUserId: string`

Behavior:
1. On mount: emit `get-file-tree` via socket. Listen for `file-tree` event to populate tree state.
2. Listen for `file-created`, `file-deleted`, `file-renamed` events to update tree in real-time without re-fetching.
3. Tree items show:
   - Folder icon (collapsible with chevron) / file icon based on extension
   - Lock indicator (lock emoji or lucide Lock icon) if file is in `activeLocks` with a different user
   - Tooltip showing who locked the file
   - Context menu (right-click): New File, New Folder, Rename, Delete
4. Context menu actions use socket events:
   - **New File:** prompt for filename → emit `create-file` with `{ path: parentDir + '/' + name, type: 'file' }`
   - **New Folder:** prompt for folder name → emit `create-file` with `{ path: parentDir + '/' + name, type: 'directory' }`
   - **Rename:** prompt for new name → emit `rename-file` with `{ oldPath, newPath }`
   - **Delete:** confirm dialog → emit `delete-file` with `{ path }`
5. Listen for `create-file-success`, `delete-file-success`, `rename-file-success`, `file-error` events.
6. Show toast notifications via `sonner` for success/error.
7. Use `ScrollArea` from `@/components/ui/scroll-area` for the tree container.
8. Style: dark theme compatible, compact item height (~28px), hover highlight, selected highlight.

**file-tree-item.tsx — Requirements:**

Props:
- `node: FileTreeNode`
- `depth: number` — for indentation (each level = 12-16px left padding)
- `isSelected: boolean`
- `isLocked: boolean`
- `lockedByUsername: string | null`
- `onSelect: () => void`
- `onContextMenu: (e: React.MouseEvent) => void`
- `expandedFolders: Set<string>` — which folders are expanded
- `onToggleFolder: (path: string) => void`

File type icon mapping (use lucide-react icons or emoji):
```
.ts/.tsx   →  TypeScript icon (blue)
.js/.jsx   →  JavaScript icon (yellow)
.py        →  Python icon
.json      →  braces icon
.md        →  markdown icon
.css       →  style icon
.html      →  globe icon
directory  →  FolderOpen/FolderClosed (based on expanded state)
default    →  File icon
```

### B-2: Rewrite Project Page with Socket Integration

**File:** `frontend/src/app/project/[projectId]/page.tsx`

This is the biggest task in Track B. The current file has all socket code as TODO comments.

**Requirements:**

1. **Auth gate (no dependency on Track A):** Read JWT token from `localStorage` via `getToken()` from `@/lib/api-client`. If no token, redirect to `/`:
   ```typescript
   const token = getToken();
   useEffect(() => {
     if (!token) router.replace('/');
   }, [token]);
   ```

2. **Socket connection flow on mount (inside useEffect):**
   ```typescript
   useEffect(() => {
     const token = getToken();
     if (!token) return;

     let mounted = true;

     const init = async () => {
       try {
         // 1. Fetch project details to get teamId
         const { project } = await api.get<{ project: ProjectData }>(`/projects/${projectId}`);
         if (!mounted) return;
         setTeamId(project.teamId);

         // 2. Connect socket
         const sock = connectSocket(token);
         setSocket(sock);

         // 3. Join project room
         sock.emit('join-project', { teamId: project.teamId, projectId });

         // 4. Register all event listeners (see step 3 below)
         registerSocketListeners(sock);
       } catch (err) {
         console.error('Failed to initialize project:', err);
         toast.error('Failed to load project');
       }
     };

     init();

     return () => {
       mounted = false;
       // Close current file, disconnect
       if (currentFileRef.current) {
         getSocket()?.emit('close-file', { filename: currentFileRef.current });
       }
       disconnectSocket();
     };
   }, [projectId]);
   ```

3. **Socket event listeners to register in the init function:**

   | Event | Handler |
   |-------|---------|
   | `joined-project` | `setIsLoading(false)` |
   | `active-locks` | `setFileLocks(data.locks)` |
   | `user-joined` | `setUsers(prev => [...prev, { id: data.userId, username: data.username }])` |
   | `user-left` | `setUsers(prev => prev.filter(u => u.id !== data.userId))` + `removeCursor(data.userId, cursorDecorationsRef)` |
   | `file-update` | If `data.filename === currentFileRef.current`: set `skipUpdateRef.current = true`, `editor.setValue(data.content)`, `skipUpdateRef.current = false` |
   | `file-opened` | Update locks: `setFileLocks(prev => [...prev, { filename: data.filename, lockedBy: data.userId, ... }])` |
   | `file-closed` | Update locks: `setFileLocks(prev => prev.filter(l => l.filename !== data.filename))` |
   | `file-locked` | `toast.info('File "' + data.filename + '" is locked by another user')` |
   | `user-cursor` | Call `updateCursor()` from cursor-service (see B-4) |
   | `user-typing` | Optional typing indicator |
   | `container-status` | `setContainerStatus(data.status)` |
   | `container-error` | `toast.error('Container error: ' + data.error)` |
   | `container-logs` | Optional: append to a container log state |
   | `terminal-output` | Convert to `ExecutionResult` and append to `output` state |
   | `command-result` | Convert to `ExecutionResult` and append to `output` state |
   | `error` | `toast.error(data.message)` |

4. **New state variables to add:**
   ```typescript
   const [socket, setSocket] = useState<Socket | null>(null);
   const [teamId, setTeamId] = useState<string | null>(null);
   const [currentFile, setCurrentFile] = useState<string | null>(null);
   const currentFileRef = useRef<string | null>(null);
   const [fileLocks, setFileLocks] = useState<FileLock[]>([]);
   const [containerStatus, setContainerStatus] = useState<string>('unknown');
   const skipUpdateRef = useRef(false);
   ```
   Keep `currentFileRef` in sync with `currentFile` via a useEffect:
   ```typescript
   useEffect(() => { currentFileRef.current = currentFile; }, [currentFile]);
   ```

5. **File selection handler:**
   ```typescript
   const handleFileSelect = useCallback((filepath: string) => {
     const sock = getSocket();
     if (!sock) return;

     // Close previous file (release lock)
     if (currentFileRef.current) {
       sock.emit('close-file', { filename: currentFileRef.current });
     }

     // Open new file (acquire lock)
     sock.emit('open-file', { filename: filepath, projectId });

     // Read file content
     sock.emit('read-file', { path: filepath });

     // Listen for content (one-time)
     sock.once('file-content', (data: { path: string; content: string }) => {
       if (data.path === filepath) {
         setCurrentFile(filepath);
         setDefaultCode(data.content);
         if (editor) {
           skipUpdateRef.current = true;
           editor.setValue(data.content);
           skipUpdateRef.current = false;
         }
       }
     });
   }, [editor, projectId]);
   ```

6. **Layout changes — add FileTree panel:**

   Add the `FileTree` component as a new resizable panel on the far left, before the notepad panel. Import it from `@/components/file-tree`:

   ```tsx
   import { FileTree } from '@/components/file-tree';
   import type { FileLock } from '@/components/file-tree/types';

   // In the ResizablePanelGroup, add BEFORE the notepad panel:
   <ResizablePanel
     className={cn(
       'border-muted-foreground border-t',
       (!monaco || !editor) && 'hidden',
     )}
     role="region"
     aria-label="File Explorer"
     collapsible
     minSize={10}
     defaultSize={15}
   >
     {socket && (
       <FileTree
         projectId={projectId}
         socket={socket}
         onFileSelect={handleFileSelect}
         activeLocks={fileLocks}
         currentUserId={getCurrentUserId()}
       />
     )}
   </ResizablePanel>
   <ResizableHandle className="bg-muted-foreground" />
   ```

   The `getCurrentUserId` helper reads from localStorage:
   ```typescript
   const getCurrentUserId = (): string => {
     const stored = getStoredUser();
     return stored?.id || '';
   };
   ```

7. **Pass socket and currentFile to child components:**
   - `CodeEditor`: add `socket` and `currentFile` props
   - `Terminal`: add `socket` prop (for command input)
   - `Notepad`: add `socket` prop (for note sync)
   - `MemoizedStatusBar`: add `containerStatus` and `currentFile` props

### B-3: Wire Up Code Editor for Real-Time Sync

**File:** `frontend/src/components/code-editor/service/editor-service.ts`

**Changes to `handleOnMount` signature — add parameters:**
```typescript
export const handleOnMount = (
  editor: monaco.editor.IStandaloneCodeEditor,
  monaco: Monaco,
  disposablesRef: RefObject<monaco.IDisposable[]>,
  setCursorPosition: Dispatch<SetStateAction<StatusBarCursorPosition>>,
  defaultCode?: string,
  socket?: Socket | null,           // NEW
  currentFileRef?: RefObject<string | null>,  // NEW
): void => {
```

**In the `onDidChangeCursorSelection` callback, add cursor emission:**
```typescript
const cursorSelectionDisposable = editor.onDidChangeCursorSelection((e) => {
  setCursorPosition({
    line: e.selection.positionLineNumber,
    column: e.selection.positionColumn,
    selected: editor.getModel()?.getValueLengthInRange(e.selection) || 0,
  });

  // Emit cursor position to backend
  if (socket?.connected && currentFileRef?.current) {
    socket.emit('cursor-position', {
      filename: currentFileRef.current,
      line: e.selection.positionLineNumber,
      column: e.selection.positionColumn,
      selection: {
        startLineNumber: e.selection.startLineNumber,
        startColumn: e.selection.startColumn,
        endLineNumber: e.selection.endLineNumber,
        endColumn: e.selection.endColumn,
      }
    });
  }
});
```

**Add Ctrl+S keybinding for save:**
```typescript
editor.addAction({
  id: 'save-file',
  label: 'Save File',
  keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
  run: () => {
    if (!socket?.connected || !currentFileRef?.current) return;
    const content = editor.getValue();
    socket.emit('save-file', { path: currentFileRef.current, content });
    // Visual feedback
    import('sonner').then(({ toast }) => toast.success('File saved'));
  },
});
```

**Changes to `handleOnChange` — add file-edit emission:**
```typescript
export const handleOnChange = (
  value: string | undefined,
  ev: monaco.editor.IModelContentChangedEvent,
  skipUpdateRef: RefObject<boolean>,
  socket?: Socket | null,           // NEW
  currentFileRef?: RefObject<string | null>,  // NEW
): void => {
  if (skipUpdateRef.current) return;

  // Emit file-edit to backend for real-time sync
  if (socket?.connected && currentFileRef?.current && value !== undefined) {
    socket.emit('file-edit', {
      filename: currentFileRef.current,
      content: value,
      diff: ev.changes.map(change => ({
        text: change.text,
        range: {
          startLineNumber: change.range.startLineNumber,
          startColumn: change.range.startColumn,
          endLineNumber: change.range.endLineNumber,
          endColumn: change.range.endColumn,
        }
      }))
    });
  }
};
```

**File:** `frontend/src/components/code-editor/index.tsx`

Update the component:
1. Add new props: `socket?: Socket | null`, `currentFile?: string | null`
2. Create a ref for currentFile: `const currentFileRef = useRef(currentFile); useEffect(() => { currentFileRef.current = currentFile ?? null; }, [currentFile]);`
3. Pass `socket` and `currentFileRef` to `handleOnMount` and `handleOnChange` calls
4. Add file-update listener (see B-4 for cursor listener):

```typescript
// Listen for remote file updates
useEffect(() => {
  if (!socket || !editorInstanceRef.current) return;

  const handleFileUpdate = (data: { filename: string; content: string; userId: string }) => {
    if (data.filename !== currentFileRef.current) return;
    skipUpdateRef.current = true;
    editorInstanceRef.current?.setValue(data.content);
    skipUpdateRef.current = false;
  };

  socket.on('file-update', handleFileUpdate);
  return () => { socket.off('file-update', handleFileUpdate); };
}, [socket]);
```

### B-4: Wire Up Multi-Cursor Collaboration

**File:** `frontend/src/components/code-editor/index.tsx` (same file as B-3)

Add cursor management inside the component:

```typescript
import type { Cursor } from '@codex/types/operation';
import { updateCursor, removeCursor } from './service/cursor-service';

// Inside the component:
const cursorDecorationsRef = useRef<Record<string, monaco.editor.IEditorDecorationsCollection>>({});
const cleanupTimeoutsRef = useRef<Record<string, NodeJS.Timeout>>({});
const monacoInstanceRef = useRef<Monaco | null>(null);
const editorInstanceRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);

// Store refs when editor mounts:
// In the handleOnMount callback or mount handler:
monacoInstanceRef.current = monacoInstance;
editorInstanceRef.current = editorInstance;

// Socket effect for cursors:
useEffect(() => {
  if (!socket || !editorInstanceRef.current || !monacoInstanceRef.current) return;

  const handleUserCursor = (data: {
    userId: string;
    username: string;
    filename: string;
    line: number;
    column: number;
    selection?: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    };
  }) => {
    // Only show cursors for the currently open file
    if (data.filename !== currentFileRef.current) return;

    // Convert backend cursor format to frontend Cursor tuple
    const cursor: Cursor = [
      data.line,
      data.column,
      data.selection?.startLineNumber,
      data.selection?.startColumn,
      data.selection?.endLineNumber,
      data.selection?.endColumn,
    ];

    const userNames = new Map<string, string>();
    userNames.set(data.userId, data.username);

    updateCursor(
      data.userId,
      cursor,
      editorInstanceRef,
      monacoInstanceRef,
      cursorDecorationsRef,
      cleanupTimeoutsRef,
      undefined,  // followUserId — can implement later
      userNames,
    );
  };

  const handleUserLeft = (data: { userId: string }) => {
    removeCursor(data.userId, cursorDecorationsRef);
  };

  socket.on('user-cursor', handleUserCursor);
  socket.on('user-left', handleUserLeft);

  return () => {
    socket.off('user-cursor', handleUserCursor);
    socket.off('user-left', handleUserLeft);
  };
}, [socket]);
```

### B-5: Wire Up Code Execution with Backend

**File:** `frontend/src/components/run-button/utils.ts`

**Rewrite `executeCode` function to use backend container execution:**

```typescript
export const executeCode = async (
  monaco: Monaco | null,
  editor: monaco.editor.IStandaloneCodeEditor | null,
  setOutput: Dispatch<SetStateAction<ExecutionResult[]>>,
  setIsRunning: Dispatch<SetStateAction<boolean>>,
  abortControllerRef: RefObject<AbortController | null>,
  args: string[],
  stdin: string,
) => {
  if (!monaco || !editor) return;

  const startTime = new Date();
  setIsRunning(true);
  abortControllerRef.current = new AbortController();

  try {
    const code = editor.getValue();
    if (!code.trim()) {
      setOutput(prev => [...prev, {
        language: 'system', version: '1.0.0',
        run: { stdout: '⚠️ No code to execute', stderr: '', code: 0, signal: null, output: '' },
        timestamp: new Date(), type: ExecutionResultType.WARNING,
      }]);
      return;
    }

    setOutput(prev => [...prev, {
      language: 'system', version: '1.0.0',
      run: { stdout: '🚀 Executing code...', stderr: '', code: 0, signal: null, output: '' },
      timestamp: startTime, type: ExecutionResultType.INFO,
    }]);

    const model = editor.getModel();
    const languageId = model?.getLanguageId() || 'plaintext';

    // Get project ID from URL
    const projectId = getProjectIdFromUrl();

    // Use REST endpoint for code execution
    const { api } = await import('@/lib/api-client');
    const command = buildExecCommand(code, languageId);

    const result = await api.post<{ code: number; stdout: string; stderr: string }>(
      `/projects/${projectId}/container/exec`,
      { command }
    );

    const endTime = new Date();
    setOutput(prev => [...prev, {
      language: languageId, version: '1.0.0',
      run: {
        stdout: result.stdout || '',
        stderr: result.stderr || '',
        code: result.code,
        signal: null,
        output: (result.stdout || '') + (result.stderr ? '\n' + result.stderr : ''),
      },
      timestamp: endTime,
      executionTime: endTime.getTime() - startTime.getTime(),
      type: result.code === 0 ? ExecutionResultType.OUTPUT : ExecutionResultType.ERROR,
    }]);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    const endTime = new Date();
    setOutput(prev => [...prev, {
      language: 'error', version: '1.0.0',
      run: { stdout: '', stderr: parseError(error), code: 1, signal: null, output: parseError(error) },
      timestamp: endTime,
      executionTime: endTime.getTime() - startTime.getTime(),
      type: ExecutionResultType.ERROR,
    }]);
  } finally {
    abortControllerRef.current = null;
    setIsRunning(false);
  }
};

/** Build shell command to execute code based on detected language */
function buildExecCommand(code: string, language: string): string {
  const escaped = code.replace(/'/g, "'\\''");
  switch (language) {
    case 'python': return `python3 -c '${escaped}'`;
    case 'javascript': case 'typescript': return `node -e '${escaped}'`;
    default: return `echo '${escaped}'`;
  }
}

/** Extract project ID from current URL path */
function getProjectIdFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const match = window.location.pathname.match(/\/project\/([^/]+)/);
  return match?.[1] || '';
}
```

### B-6: Add Interactive Terminal Input

**File:** `frontend/src/components/terminal/index.tsx`

The current terminal component only displays `ExecutionResult[]` passed via props. Add interactive command input:

**Changes:**

1. Add `socket` prop:
   ```typescript
   interface TerminalProps {
     results: ExecutionResult[];
     setResults: Dispatch<SetStateAction<ExecutionResult[]>>;
     socket?: Socket | null;
   }
   ```

2. Add command input state and handler at the bottom of the terminal:
   ```typescript
   const [command, setCommand] = useState('');
   const [commandHistory, setCommandHistory] = useState<string[]>([]);
   const [historyIdx, setHistoryIdx] = useState(-1);
   const inputRef = useRef<HTMLInputElement>(null);

   const handleSubmitCommand = () => {
     if (!command.trim() || !socket?.connected) return;

     // Show command in output
     setResults(prev => [...prev, {
       language: 'shell', version: '1.0.0',
       run: { stdout: `$ ${command}`, stderr: '', code: 0, signal: null, output: '' },
       timestamp: new Date(), type: ExecutionResultType.INFO,
     }]);

     socket.emit('execute-command', { command: command.trim() });
     setCommandHistory(prev => [...prev, command.trim()]);
     setHistoryIdx(-1);
     setCommand('');
   };

   const handleKeyDown = (e: React.KeyboardEvent) => {
     if (e.key === 'Enter') {
       e.preventDefault();
       handleSubmitCommand();
     } else if (e.key === 'ArrowUp') {
       e.preventDefault();
       if (commandHistory.length > 0) {
         const newIdx = historyIdx < commandHistory.length - 1 ? historyIdx + 1 : historyIdx;
         setHistoryIdx(newIdx);
         setCommand(commandHistory[commandHistory.length - 1 - newIdx]);
       }
     } else if (e.key === 'ArrowDown') {
       e.preventDefault();
       if (historyIdx > 0) {
         const newIdx = historyIdx - 1;
         setHistoryIdx(newIdx);
         setCommand(commandHistory[commandHistory.length - 1 - newIdx]);
       } else {
         setHistoryIdx(-1);
         setCommand('');
       }
     }
   };
   ```

3. Add the input field in the JSX, after the results list:
   ```tsx
   {socket?.connected && (
     <div className="flex items-center gap-x-2 border-t border-muted-foreground/20 px-3 py-2">
       <span className="text-muted-foreground text-xs font-mono">$</span>
       <input
         ref={inputRef}
         value={command}
         onChange={(e) => setCommand(e.target.value)}
         onKeyDown={handleKeyDown}
         placeholder="Type a command..."
         className="flex-1 bg-transparent text-sm font-mono outline-none text-foreground placeholder:text-muted-foreground"
       />
     </div>
   )}
   ```

**In the Project page (`page.tsx`)**, wire up `terminal-output` and `command-result` events:
```typescript
// Inside the socket event registration:
sock.on('terminal-output', (data: { type: string; data: string }) => {
  setOutput(prev => [...prev, {
    language: 'shell', version: '1.0.0',
    run: {
      stdout: data.type === 'stdout' ? data.data : '',
      stderr: data.type === 'stderr' ? data.data : '',
      code: 0, signal: null, output: data.data,
    },
    timestamp: new Date(),
    type: data.type === 'stderr' ? ExecutionResultType.ERROR : ExecutionResultType.OUTPUT,
  }]);
});

sock.on('command-result', (data: { stdout: string; stderr: string; exitCode: number }) => {
  setOutput(prev => [...prev, {
    language: 'shell', version: '1.0.0',
    run: {
      stdout: data.stdout, stderr: data.stderr,
      code: data.exitCode, signal: null,
      output: data.stdout + (data.stderr ? '\n' + data.stderr : ''),
    },
    timestamp: new Date(),
    type: data.exitCode === 0 ? ExecutionResultType.OUTPUT : ExecutionResultType.ERROR,
  }]);
});
```

### B-7: Wire Up Notepad Real-Time Sync

**File:** `frontend/src/components/notepad/components/notepad-main.tsx`

**Changes:**

1. Add `socket` prop:
   ```typescript
   interface MarkdownEditorProps {
     markdown: string;
     socket?: Socket | null;
   }
   ```

2. Uncomment and implement the socket listener:
   ```typescript
   useEffect(() => {
     if (!socket) return;

     const handleNoteUpdate = (value: string) => {
       contentRef.current = value;
       markdownEditorRef.current?.setMarkdown(value);
     };

     socket.on('note-update', handleNoteUpdate);
     return () => { socket.off('note-update', handleNoteUpdate); };
   }, [socket]);
   ```

3. In the `onChange` handler, emit the update (with debounce to avoid flooding):
   ```typescript
   const onChange = (value: string) => {
     contentRef.current = value;
     if (socket?.connected) {
       socket.emit('note-update', value);
     }
   };
   ```

4. **Update parent `Notepad` component** (`frontend/src/components/notepad/index.tsx`):
   Accept `socket` prop and forward it to `MarkdownEditorMain`.

**Backend requirement:** The backend's `sockets/index.js` does NOT currently have a `note-update` event handler. See task B-11 for the backend change.

### B-8: Wire Up Latency Test WebSocket Measurement

**File:** `frontend/src/components/latency-test/index.tsx`

**Changes to `singleTest` function:**

Replace the socket latency placeholder with a real measurement:

```typescript
const singleTest = async (): Promise<{ http: number; socket: number }> => {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || '';

  // HTTP latency
  const httpStart = performance.now();
  const response = await fetch(`${apiUrl}/health`);
  if (!response.ok) throw new Error('HTTP request failed');
  const httpLatency = Math.round(performance.now() - httpStart);

  // WebSocket latency
  const { getSocket } = await import('@/lib/socket');
  const socket = getSocket();
  let socketLatency = 0;

  if (socket?.connected) {
    socketLatency = await new Promise<number>((resolve) => {
      const start = performance.now();
      // Use get-container-status as a ping (lightweight event)
      socket.emit('get-container-status', {});

      const timeout = setTimeout(() => {
        socket.off('container-status', handler);
        resolve(-1); // timeout
      }, 5000);

      const handler = () => {
        clearTimeout(timeout);
        resolve(Math.round(performance.now() - start));
      };

      socket.once('container-status', handler);
    });
  }

  return { http: httpLatency, socket: socketLatency };
};
```

### B-9: Add Container Status to StatusBar

**File:** `frontend/src/components/status-bar/index.tsx`

Read the current file first to understand its props/structure. Then add:

1. New props: `containerStatus?: string`, `currentFile?: string`
2. Display container status dot + label
3. Display current filename

```tsx
// Add to the status bar JSX (likely in the left or right section):
{containerStatus && (
  <div className="flex items-center gap-x-1.5">
    <span className={cn(
      'size-1.5 rounded-full',
      containerStatus === 'running' && 'bg-green-500',
      containerStatus === 'paused' && 'bg-yellow-500',
      containerStatus === 'stopped' && 'bg-red-500',
      !['running', 'paused', 'stopped'].includes(containerStatus) && 'bg-muted-foreground',
    )} />
    <span className="text-xs capitalize">{containerStatus}</span>
  </div>
)}
{currentFile && (
  <span className="text-muted-foreground text-xs truncate max-w-[200px]">{currentFile}</span>
)}
```

### B-10: Handle Project Initialization (Default File & Notepad)

When the project page loads and `joined-project` is received:
1. Request file tree: `socket.emit('get-file-tree', { projectId })`
2. When `file-tree` is received, auto-open the first file:
   - Look for `main.py`, `index.js`, or `README.md` in the root
   - If found, call `handleFileSelect(filepath)`
   - Otherwise, open the first file found
3. Set a default notepad content: `'# Project Notes\n\nAdd your notes here...'`

This logic goes in the project page's `joined-project` event handler.

### B-11: Backend Change — Add `note-update` Socket Handler

**File:** `backend/src/sockets/index.js`

Add this handler inside the `io.on('connection', (socket) => { ... })` block, after the `typing` event handler:

```javascript
/**
 * Notepad content sync (broadcast to room)
 */
socket.on('note-update', (data) => {
  if (!socket.currentRoom) return;
  socket.to(socket.currentRoom).emit('note-update', data);
});
```

This is the **ONLY backend change** needed for the entire integration.

---

## Files Track B Creates/Modifies — Summary

| Action | Path |
|--------|------|
| CREATE | `src/components/file-tree/index.tsx` |
| CREATE | `src/components/file-tree/file-tree-item.tsx` |
| CREATE | `src/components/file-tree/types.ts` |
| MODIFY | `src/app/project/[projectId]/page.tsx` (major rewrite — socket integration) |
| MODIFY | `src/components/code-editor/index.tsx` (socket events, cursor sync, file-update listener) |
| MODIFY | `src/components/code-editor/service/editor-service.ts` (emit cursor + file-edit + save keybinding) |
| MODIFY | `src/components/run-button/utils.ts` (backend container exec) |
| MODIFY | `src/components/terminal/index.tsx` (command input, socket prop) |
| MODIFY | `src/components/notepad/components/notepad-main.tsx` (socket sync) |
| MODIFY | `src/components/notepad/index.tsx` (forward socket prop) |
| MODIFY | `src/components/latency-test/index.tsx` (WebSocket latency) |
| MODIFY | `src/components/status-bar/index.tsx` (container status, current file) |
| MODIFY | `backend/src/sockets/index.js` (note-update handler — ONLY backend change) |

---

## Testing This Track Independently

You can test the entire Track B flow **without** Track A being implemented:

### Prerequisites
- Backend running: `cd backend && node src/server.js` (with MongoDB and Docker running)
- Frontend running: `cd frontend && pnpm dev`
- A valid JWT token (register a user via curl or Postman first)

### Getting a JWT Token Without Track A

```bash
# Register a test user
curl -X POST http://localhost:5000/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"test@example.com","username":"testuser","password":"password123"}'

# Response: { "message": "...", "token": "eyJ...", "user": { ... } }
```

### Setting Up Browser for Testing

Open browser console at `http://localhost:3000` and run:
```javascript
// Paste the JWT token from the curl response
localStorage.setItem('codex-token', 'eyJ...');

// Also set user data
localStorage.setItem('codex-user', JSON.stringify({
  id: 'user-id-from-response',
  username: 'testuser',
  email: 'test@example.com'
}));
```

Then create a team and project via curl:
```bash
TOKEN="eyJ..."

# Create team
curl -X POST http://localhost:5000/api/teams \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Test Team"}'
# Response: { "team": { "teamId": "...", ... } }

# Create project
TEAM_ID="..."
curl -X POST http://localhost:5000/api/projects \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"test\",\"teamId\":\"$TEAM_ID\",\"type\":\"python\"}"
# Response: { "project": { "projectId": "...", ... } }
```

### Test Sequence

1. Navigate to `http://localhost:3000/project/{projectId}`
2. **Socket connection:** Check browser console for `[Socket] Connected: ...`
3. **File tree loads:** Python boilerplate files appear in left panel
4. **Open file:** Click `main.py` → content loads in editor
5. **Edit:** Type code → no errors in console
6. **Save:** Ctrl+S → toast "File saved"
7. **File CRUD:** Right-click tree → New File → create `test.py` → appears in tree
8. **Run code:** Click Run button → output appears in terminal
9. **Terminal input:** Type `ls` in terminal → see file listing
10. **Multi-user:** Open second browser with different JWT → see cursors

### Build Verification
```bash
cd frontend
pnpm --filter client tsc --noEmit  # Type check
pnpm build                          # Full build
```

---

## Integration Contract

Track A and Track B share **zero files** in their modification lists. The only overlap is the Shared Foundation files.

### What Track A Expects From Track B

Nothing. Track A's auth guard on the project layout only wraps `{children}` — it doesn't care what the project page renders.

### What Track B Must NOT Touch

These files are owned exclusively by Track A:
- `app/(home)/page.tsx`
- `app/dashboard/` (entire directory)
- `lib/auth-context.tsx`
- `app/oauth/` (entire directory)
- `components/leave-dialog.tsx`
- `app/layout.tsx`
- `app/project/[projectId]/layout.tsx`

### How Track B Reads Auth Without Track A

Track B reads the JWT token directly from `localStorage` via `getToken()` from `lib/api-client.ts`. It does **NOT** import `useAuth` from `lib/auth-context.tsx`. This means:

- Track B works correctly whether `AuthProvider` is present or not
- The project page's auth check is a simple `if (!token) redirect('/')` — no context dependency
- User data comes from `getStoredUser()` reading `localStorage('codex-user')`

### Shared Foundation Files (Don't Modify After Initial Setup)

| File | Track A Created? | Track B Created? |
|------|-----------------|-----------------|
| `lib/api-client.ts` | Could be either | Could be either |
| `lib/socket.ts` | Could be either | Could be either |
| `lib/utils.ts` (generateColor) | Could be either | Could be either |
| `packages/types/user.ts` | Could be either | Could be either |
| `packages/types/message.ts` | Could be either | Could be either |
| `packages/types/package.json` | Could be either | Could be either |

---

## Final Merge Checklist (After Both Tracks Merge)

### 1. Check for File Conflicts
```bash
git diff --name-only track-a..main | sort > /tmp/a-files.txt
git diff --name-only track-b..main | sort > /tmp/b-files.txt
comm -12 /tmp/a-files.txt /tmp/b-files.txt
# Should output ONLY shared foundation files
```

### 2. Install Dependencies and Build
```bash
cd frontend
pnpm install --no-frozen-lockfile
pnpm --filter client tsc --noEmit
pnpm build
```

### 3. Full E2E Test
1. Register → Login → Create team → Create project → Click project card
2. File tree loads → Open file → Edit → Ctrl+S → Run code → Terminal input
3. Second user joins → see cursors → see real-time edits
4. Leave project → back to dashboard

### 4. Cleanup Verification
```bash
grep -rn "RoomServiceMsg\|CodeServiceMsg" frontend/src/ --include="*.ts" --include="*.tsx"
# Should return 0 results

grep -rn "TODO.*socket\|TODO.*WebSocket" frontend/src/ --include="*.ts" --include="*.tsx" | grep -v node_modules
# Review each — only future features should remain
```

### 5. Environment Variables

**Frontend** (`frontend/src/.env`):
```env
NEXT_PUBLIC_ENV=development
NEXT_PUBLIC_CLIENT_URL=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:5000/api
NEXT_PUBLIC_WS_URL=http://localhost:5000
NEXT_PUBLIC_GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
```

**Backend** (`backend/.env`):
```env
PORT=5000
MONGODB_URI=mongodb://localhost:27017/codex
JWT_SECRET=your-secret-key-change-in-production
JWT_EXPIRES_IN=7d
ALLOWED_ORIGINS=http://localhost:3000
ENABLE_CONTAINER_POOL=false
PROJECTS_DIR=./projects
NODE_ENV=development
```
