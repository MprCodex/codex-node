# Track A — Auth, Teams, Projects & Dashboard

> **Copilot Prompt for Developer A.** This is a self-contained, step-by-step guide to implement
> authentication, team/project management, dashboard UI, and protected routing for the CodeX
> frontend. This track has **zero dependency** on Track B (Real-Time Collaboration).
>
> Execute the **Shared Foundation** tasks first (or confirm they're already done), then proceed
> through tasks **A-1 to A-10** in order.

---

## Table of Contents

1. [Codebase Context](#codebase-context)
2. [Shared Foundation (Must Be Done First)](#shared-foundation)
3. [Track A Tasks (A-1 → A-10)](#track-a-tasks)
4. [Files Summary](#files-track-a-createsmodifies--summary)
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
│   │   ├── sockets/index.js          # All WebSocket event handlers
│   │   ├── services/                 # containerService, fileService, terminalService, projectService
│   │   ├── middleware/               # auth.js (JWT), teamAuth.js (role guards)
│   │   └── models/index.js           # MongoDB native driver Models class
│   └── docs/API_REFERENCE.md
│
└── frontend/                         # Next.js 15 (App Router) + pnpm workspaces
    ├── src/                          # Main Next.js app (workspace name: "client")
    │   ├── app/
    │   │   ├── (home)/page.tsx       # Landing page — has disabled auth buttons (TODO)
    │   │   ├── project/[projectId]/  # Editor workspace — all socket code is TODO stubs
    │   │   ├── api/status/route.ts   # Proxies backend /health
    │   │   └── api/github/token/     # GitHub OAuth token exchange
    │   ├── components/               # All UI components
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

### Backend API Endpoints (Track A Scope)

| Area | Method | Endpoint | Auth | Key Fields |
|------|--------|----------|------|------------|
| **Auth** | `POST` | `/api/auth/register` | No | `{ email, username, password }` → `{ token, user }` |
| **Auth** | `POST` | `/api/auth/login` | No | `{ email, password }` → `{ token, user }` |
| **Auth** | `GET` | `/api/auth/me` | JWT | → `{ user: { userId, email, username, createdAt } }` |
| **Teams** | `POST` | `/api/teams` | JWT | `{ name }` → `{ team }` |
| **Teams** | `GET` | `/api/teams` | JWT | → `{ teams[] }` |
| **Teams** | `GET` | `/api/teams/:teamId` | JWT+Member | → `{ team }` |
| **Teams** | `POST` | `/api/teams/:teamId/members` | JWT+Admin | `{ userEmail, role? }` → `{ member }` |
| **Teams** | `DELETE` | `/api/teams/:teamId/members/:userId` | JWT+Admin | |
| **Teams** | `PATCH` | `/api/teams/:teamId` | JWT+Admin | `{ name? }` |
| **Projects** | `POST` | `/api/projects` | JWT | `{ name, teamId, type? }` → `{ project, container }` |
| **Projects** | `GET` | `/api/projects` | JWT | → `{ projects[] }` |
| **Projects** | `GET` | `/api/projects/:projectId` | JWT+Access | → `{ project }` |
| **Projects** | `PATCH` | `/api/projects/:projectId` | JWT+Access | `{ name? }` |
| **Projects** | `DELETE` | `/api/projects/:projectId` | JWT+Access | Admin/owner only |
| **Health** | `GET` | `/health` | No | → `{ status, uptime, system }` |

### Current Frontend State

- **No state management library** — all state is local `useState`/`useRef`
- **No auth context** — no JWT storage, no protected routes
- **No socket connection** — all WebSocket code is commented-out TODO stubs
- **Missing `generateColor`** — imported by `cursor-service.ts` and `avatar/utils.ts` but not exported from `lib/utils.ts`
- **Old message enums** — `packages/types/message.ts` has the old room-based protocol (single-char codes); unused but must be replaced
- **`socket.io-client` already installed** in `src/package.json`
- **`zod` already installed** — use for form validation
- **Existing UI shell** is fully functional: Monaco editor, terminal panel, notepad, live preview, toolbar, settings. All panels work with local state; they just need real data.

---

## Shared Foundation

> **IMPORTANT:** These 6 steps create the shared infrastructure that both tracks depend on.
> Either developer can do these, or split them. They MUST be merged before either track
> begins its work. The shared foundation touches files that neither track modifies afterwards.
>
> If Developer B has already completed these, skip to [Track A Tasks](#track-a-tasks).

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

A Socket.IO client singleton that both tracks import. Track A uses `disconnectSocket()` in the leave dialog; Track B uses the full API.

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

## Track A Tasks

> **Scope:** Authentication flow, team/project management UI, dashboard page, protected
> routing, and the home page auth forms.
>
> **Does NOT touch:** `components/code-editor/`, `components/terminal/`, `components/notepad/`,
> `components/run-button/`, `components/live-preview/`, `components/status-bar/`,
> `app/project/[projectId]/page.tsx`, `lib/socket.ts`, or any socket event wiring.
>
> **Depends on shared foundation:** `lib/api-client.ts`, `@codex/types/user.ts`

### A-1: Create Auth Context Provider

**File:** `frontend/src/lib/auth-context.tsx` (NEW)

Create a React Context that wraps the app and manages authentication state. This context provides:
- `user: User | null` — current authenticated user
- `token: string | null` — JWT token
- `isAuthenticated: boolean`
- `isLoading: boolean` — true while checking stored token on mount
- `login(email, password): Promise<void>`
- `register(email, username, password): Promise<void>`
- `logout(): void`

**Implementation details:**

```typescript
'use client';

import { createContext, useContext, useCallback, useEffect, useState, type ReactNode } from 'react';

import type { User, AuthResponse } from '@codex/types/user';

import { api, getToken, setToken, removeToken, getStoredUser, setStoredUser } from './api-client';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, username: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // On mount: check localStorage for existing token, validate with GET /api/auth/me
  useEffect(() => {
    const stored = getToken();
    if (!stored) {
      setIsLoading(false);
      return;
    }
    setTokenState(stored);

    api.get<{ user: User }>('/auth/me')
      .then(({ user: u }) => {
        // Normalize: backend returns userId, frontend expects id
        const normalized: User = { ...u, id: u.userId ?? u.id };
        setUser(normalized);
        setStoredUser(normalized);
      })
      .catch(() => {
        removeToken();
        setTokenState(null);
      })
      .finally(() => setIsLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api.post<AuthResponse>('/auth/login', { email, password });
    const normalized: User = { ...data.user, id: data.user.userId ?? data.user.id };
    setToken(data.token);
    setTokenState(data.token);
    setUser(normalized);
    setStoredUser(normalized);
  }, []);

  const register = useCallback(async (email: string, username: string, password: string) => {
    const data = await api.post<AuthResponse>('/auth/register', { email, username, password });
    const normalized: User = { ...data.user, id: data.user.userId ?? data.user.id };
    setToken(data.token);
    setTokenState(data.token);
    setUser(normalized);
    setStoredUser(normalized);
  }, []);

  const logout = useCallback(() => {
    removeToken();
    setTokenState(null);
    setUser(null);
    if (typeof window !== 'undefined') window.location.href = '/';
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, isAuthenticated: !!user, isLoading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
```

### A-2: Wrap Root Layout with AuthProvider

**File:** `frontend/src/app/layout.tsx`

**Action:** Import `AuthProvider` from `@/lib/auth-context` and wrap the children:

```tsx
// Add import:
import { AuthProvider } from '@/lib/auth-context';

// In the return JSX, wrap children inside AuthProvider:
<AuthProvider>
  {children}
</AuthProvider>
```

Place `AuthProvider` inside `ThemeProvider` and outside `TooltipProvider`. The nesting order should be:
`ThemeProvider > AuthProvider > TooltipProvider > {children}`

### A-3: Rewrite Home Page with Auth Forms

**File:** `frontend/src/app/(home)/page.tsx`

**IMPORTANT:** This file is currently a server component (`async function`). It must become a client component because auth forms need `useState` and `useAuth`.

**Action:** Rewrite the page with these requirements:

1. Add `'use client';` at the top
2. Remove the `async` keyword from the page function
3. Import `useAuth` from `@/lib/auth-context` and `useRouter` from `next/navigation`
4. Replace the disabled auth card with a **tabbed login/register form**:
   - Two tabs: "Sign In" and "Create Account"
   - Sign In tab: email + password fields, submit button, error display
   - Create Account tab: email + username + password + confirm password fields, submit button, error display
   - Form validation with `zod` (already installed):
     - Email: valid email format
     - Username: 3-30 characters, alphanumeric + underscore + hyphen
     - Password: minimum 6 characters
     - Confirm password: must match password
   - Show error messages from API (e.g., "Email already registered")
   - On successful login/register: redirect to `/dashboard`
   - While `isLoading` from auth context: show spinner
   - If already authenticated: redirect to `/dashboard` immediately
5. Keep all existing UI elements: `AnimatedGridBackground`, the left/right layout, the branding text,
   `ShowcaseGrid`, the bottom bar with `Status`, `LatencyTestButton`, `AboutButton`
6. Use existing UI components from `@/components/ui/`:
   - `Card`, `CardContent`, `CardHeader`, `CardTitle`, `CardDescription`
   - `Button`
   - `Input` (from `@/components/ui/input`)
   - `Label` (from `@/components/ui/label`)
   - Use Tabs component (create `@/components/ui/tabs` if it doesn't exist — see task A-10)
7. Show `toast` from `sonner` on login/register errors

**Visual layout reference — the auth card currently looks like this:**
```tsx
<Card className="bg-background/50 backdrop-blur">
  <CardHeader>
    <CardTitle>Get Started</CardTitle>
    <CardDescription>Sign in or create an account to start collaborating</CardDescription>
  </CardHeader>
  <CardContent className="space-y-4">
    {/* Replace disabled buttons with tabbed forms */}
  </CardContent>
</Card>
```

### A-4: Create Dashboard Page

**File:** `frontend/src/app/dashboard/page.tsx` (NEW)
**File:** `frontend/src/app/dashboard/layout.tsx` (NEW)

The dashboard is the main authenticated page that shows:
- Header bar with: logo, user info (username, email), logout button
- Team list panel (sidebar or top section)
- Team details + project list (main section)
- "Create Team" button
- "Create Project" button (within selected team)

**Layout file** (`layout.tsx`):
- `'use client'` component
- Check auth state via `useAuth`; if not authenticated and not loading, redirect to `/`
- Show loading spinner while auth is being checked
- Provide a consistent page frame: header with app logo, user info, logout button

**Page file** (`page.tsx`):
- `'use client'` component
- **State:**
  - `teams: Team[]` — loaded from `GET /api/teams`
  - `selectedTeam: Team | null` — currently selected team details
  - `projects: Project[]` — projects for selected team
  - `isLoading: boolean`
- **On mount:** Call `api.get<{ teams: Team[] }>('/teams')` to load user's teams
- **When team selected:** Call `api.get<{ team: Team }>('/teams/' + teamId)` to get full team details including member list
- **Create Team dialog:**
  - Modal/dialog with name input field (3-50 characters)
  - Calls `api.post<{ team: Team }>('/teams', { name })`
  - On success: append to teams list, select the new team
- **Create Project dialog:**
  - Modal/dialog with name input + type dropdown (python / nodejs / nextjs)
  - Calls `api.post<{ project: Project }>('/projects', { name, teamId: selectedTeam.teamId, type })`
  - On success: append to projects list, show success toast
  - NOTE: Project creation also triggers container provisioning on the backend (may take a few seconds)
- **Project card:** Shows:
  - Project name
  - Project type badge (Python / Node.js / Next.js)
  - Container status dot (green=running, yellow=paused, red=stopped, gray=not-assigned)
  - Created date
  - Click action: `router.push('/project/' + projectId)`
- **Team members section:** Shows:
  - Member list with avatars (use existing `Avatar` component), username, role badge
  - Admin/owner users see "Invite Member" button
  - Invite member: email input dialog, calls `api.post('/teams/' + teamId + '/members', { userEmail })`
  - Admin/owner users see remove button per member (not self), calls `api.delete('/teams/' + teamId + '/members/' + userId)`

**Backend types needed** (define in a local `types.ts` file within the dashboard directory or inline):

```typescript
interface Team {
  teamId: string;
  name: string;
  members: TeamMember[];
  projects: string[];
  createdAt: string;
  lastActive: string;
}

interface TeamMember {
  userId: string;
  username?: string;
  email?: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
}

interface Project {
  projectId: string;
  name: string;
  type: string;
  teamId: string;
  createdBy: string;
  container: {
    containerId: string | null;
    status: string;
    hostPort: number | null;
  };
  createdAt: string;
}
```

### A-5: Create Protected Route Guard for Project Layout

**File:** `frontend/src/app/project/[projectId]/layout.tsx` (MODIFY)

**Current state:** Server component with `Metadata` export, simple div wrapper.

**New state:** Client component with auth guard.

**Action:** Rewrite the layout:

```tsx
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { useAuth } from '@/lib/auth-context';
import { Spinner } from '@/components/spinner';

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/');
    }
  }, [isLoading, isAuthenticated, router]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  return <div className="h-full overflow-y-hidden">{children}</div>;
}
```

**Note:** This removes the static `Metadata` export. If SEO metadata is needed for project pages, create a separate `generateMetadata` in a parallel server-component file or accept that project pages are client-rendered.

### A-6: Update Leave Button / Dialog

**File:** `frontend/src/components/leave-dialog.tsx`

**Current behavior:** `handleLeaveProject` just does `router.push('/')`.

**New behavior:**
1. Import `disconnectSocket` from `@/lib/socket`
2. Call `disconnectSocket()` before navigating
3. Navigate to `/dashboard` instead of `/`

```typescript
import { disconnectSocket } from '@/lib/socket';

const handleLeaveProject = () => {
  disconnectSocket();
  router.push('/dashboard');
};
```

### A-7: Create Team Members Management Component

**File:** `frontend/src/components/team-members.tsx` (NEW)

A reusable component for the dashboard that displays team members and allows admin operations:

**Props:**
```typescript
interface TeamMembersProps {
  teamId: string;
  members: TeamMember[];
  currentUserId: string;
  currentUserRole: string;
  onMemberAdded: (member: TeamMember) => void;
  onMemberRemoved: (userId: string) => void;
}
```

**Behavior:**
- Renders member list with `Avatar` component, username, role badge (owner/admin/member), join date
- If `currentUserRole` is `owner` or `admin`:
  - Shows "Invite Member" button → opens dialog with email input
  - On submit: calls `api.post('/teams/' + teamId + '/members', { userEmail })` → calls `onMemberAdded`
  - Shows remove button next to each member (except current user and owners)
  - On remove: confirm dialog → calls `api.delete('/teams/' + teamId + '/members/' + userId)` → calls `onMemberRemoved`
- Error handling: show toast for "User not found", "Already a member", etc.
- Use existing UI components: `Button`, `Dialog`, `Input`, `Label`, `Avatar`

### A-8: Integrate GitHub OAuth with Backend Auth

**File:** `frontend/src/app/oauth/github/callback/page.tsx`

**Current behavior:** Exchanges GitHub OAuth code for access token, stores in sessionStorage, redirects to `/`.

**New behavior after getting GitHub access token and GitHub user profile:**

1. Fetch GitHub user profile (this is already done: `fetchGitHubUser(token)`)
2. Try to log in with the GitHub user's email:
   ```typescript
   try {
     await authContext.login(githubUser.email, '');
   } catch {
     // Login failed — user doesn't exist, so register
     await authContext.register(
       githubUser.email,
       githubUser.login,  // GitHub username
       crypto.randomUUID() // random password — user won't use it (they'll OAuth)
     );
   }
   ```
3. Store GitHub access token in sessionStorage (keep existing behavior for GitHub API access)
4. Redirect to `/dashboard` instead of `/`

**IMPORTANT:** The backend currently only supports email+password auth. GitHub OAuth on the frontend uses the GitHub profile's email to register/login via the standard auth endpoints. The random password for registration is fine because GitHub OAuth users will always authenticate via OAuth flow, not direct password login. A proper GitHub OAuth backend endpoint can be added later.

### A-9: Update `.env.example`

**File:** `frontend/src/.env.example`

Ensure it documents all environment variables used by Track A. It should already have most of these from previous session updates, but verify:

```env
NEXT_PUBLIC_ENV=development
NEXT_PUBLIC_CLIENT_URL=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:5000/api
NEXT_PUBLIC_WS_URL=http://localhost:5000
NEXT_PUBLIC_GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
TURBO_TEAM=
TURBO_TOKEN=
```

### A-10: Add Tabs UI Component (if missing)

**File:** `frontend/src/components/ui/tabs.tsx` (NEW, if not exists)

Check if `@/components/ui/tabs` exists. If not, create it using the shadcn/ui Tabs pattern with `@radix-ui/react-tabs`:

```bash
# First check if @radix-ui/react-tabs is installed
pnpm --filter client list @radix-ui/react-tabs

# If not installed:
pnpm --filter client add @radix-ui/react-tabs
```

Then create the component following shadcn/ui conventions:

```typescript
'use client';

import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';

import { cn } from '@/lib/utils';

const Tabs = TabsPrimitive.Root;

const TabsList = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(
      'bg-muted text-muted-foreground inline-flex h-10 items-center justify-center rounded-md p-1',
      className,
    )}
    {...props}
  />
));
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'ring-offset-background focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:shadow-sm',
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      'ring-offset-background focus-visible:ring-ring mt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
      className,
    )}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent };
```

---

## Files Track A Creates/Modifies — Summary

| Action | Path |
|--------|------|
| CREATE | `src/lib/auth-context.tsx` |
| CREATE | `src/app/dashboard/page.tsx` |
| CREATE | `src/app/dashboard/layout.tsx` |
| CREATE | `src/components/team-members.tsx` |
| CREATE | `src/components/ui/tabs.tsx` (if missing) |
| MODIFY | `src/app/layout.tsx` (wrap with AuthProvider) |
| MODIFY | `src/app/(home)/page.tsx` (auth forms, client component) |
| MODIFY | `src/app/project/[projectId]/layout.tsx` (auth guard) |
| MODIFY | `src/app/oauth/github/callback/page.tsx` (backend auth integration) |
| MODIFY | `src/components/leave-dialog.tsx` (disconnect + /dashboard) |
| MODIFY | `src/.env.example` (verify completeness) |

---

## Testing This Track Independently

You can test the entire Track A flow **without** Track B being implemented:

### Prerequisites
- Backend running: `cd backend && node src/server.js` (with MongoDB and Docker running)
- Frontend running: `cd frontend && pnpm dev`

### Test Sequence

1. **Registration:** Go to `http://localhost:3000` → "Create Account" tab → fill form → submit
   - Expected: Redirect to `/dashboard`, user appears in header
2. **Login:** Logout → Sign in with same credentials
   - Expected: Redirect to `/dashboard`
3. **Team creation:** Click "Create Team" → enter name → submit
   - Expected: Team appears in sidebar/list
4. **Invite member:** Register a second user in another browser → go back to first user → invite by email
   - Expected: Member appears in team members list
5. **Project creation:** Select team → "Create Project" → name: "test", type: "python" → submit
   - Expected: Project card appears with container status (may show "creating" then "running")
6. **Enter project:** Click project card
   - Expected: Navigate to `/project/{id}` — will show the editor shell (without file tree/sockets, that's Track B)
7. **Leave project:** Click Leave button
   - Expected: Redirect to `/dashboard`
8. **Auth persistence:** Refresh page
   - Expected: Still logged in (JWT in localStorage, validated via `GET /api/auth/me`)
9. **Token expiry:** Clear localStorage → refresh
   - Expected: Redirect to home page

### Build Verification
```bash
cd frontend
pnpm --filter client tsc --noEmit  # Type check
pnpm build                          # Full build
```

---

## Integration Contract

Track A and Track B share **zero files** in their modification lists. The only overlap is the Shared Foundation files.

### What Track B Expects From Track A

Nothing. Track B reads JWT directly from `localStorage` via `getToken()` — it does **not** import `useAuth`.

### What Track A Must NOT Touch

These files are owned exclusively by Track B:
- `components/code-editor/` (all files)
- `components/terminal/`
- `components/notepad/`
- `components/run-button/`
- `components/live-preview/`
- `components/status-bar/`
- `components/latency-test/`
- `app/project/[projectId]/page.tsx`
- `lib/socket.ts`
- `backend/src/sockets/index.js`

### Shared Foundation Files (Don't Modify After Initial Setup)

| File | Track A Created? | Track B Created? |
|------|-----------------|-----------------|
| `lib/api-client.ts` | Could be either | Could be either |
| `lib/socket.ts` | Could be either | Could be either |
| `lib/utils.ts` (generateColor) | Could be either | Could be either |
| `packages/types/user.ts` | Could be either | Could be either |
| `packages/types/message.ts` | Could be either | Could be either |
| `packages/types/package.json` | Could be either | Could be either |
