# CodeX Frontend Integration Guide

A comprehensive guide to building a collaborative VS Code-like web IDE frontend for the CodeX platform.

---

## Table of Contents

1. [Overview](#overview)
2. [Quick Start Setup](#quick-start-setup)
3. [Project Structure](#project-structure)
4. [Authentication Flow](#authentication-flow)
5. [Team & Project Management](#team--project-management)
6. [File System Interface](#file-system-interface)
7. [Real-Time Collaboration](#real-time-collaboration)
8. [Terminal Integration](#terminal-integration)
9. [State Management](#state-management)
10. [Complete Working Example](#complete-working-example)
11. [Error Handling & Edge Cases](#error-handling--edge-cases)
12. [Performance Optimization](#performance-optimization)
13. [Deployment Considerations](#deployment-considerations)

---

## Overview

### What You're Building

CodeX is a collaborative web-based IDE that allows multiple developers to work on code projects simultaneously. Think of it as "Google Docs for code" - multiple users can see each other's changes in real-time, run code in isolated containers, and collaborate through integrated terminals.

**Key Features You'll Implement:**
- 🔐 User authentication with JWT tokens
- 👥 Team and project management
- 📁 File explorer with create/edit/delete capabilities
- ✏️ Monaco Editor (VS Code's editor) with syntax highlighting
- 🔒 File locking for conflict prevention
- 🔄 Real-time file synchronization across team members
- 💻 Integrated terminal connected to Docker containers
- 🐳 Container status monitoring and management

### Tech Stack

| Technology | Purpose | Version |
|------------|---------|---------|
| React | UI Framework | 18+ |
| TypeScript | Type Safety | 5+ |
| Monaco Editor | Code Editor | Latest |
| Xterm.js | Terminal Emulator | 5+ |
| Socket.io Client | WebSocket Communication | 4+ |
| Axios | HTTP Client | 1+ |
| Zustand | State Management | 4+ |
| React Router | Navigation | 6+ |

### Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Frontend (React)                            │
├─────────────┬─────────────┬─────────────┬─────────────┬────────────┤
│  Auth       │  Editor     │  File Tree  │  Terminal   │  Teams     │
│  Module     │  (Monaco)   │  Component  │  (Xterm.js) │  Manager   │
└──────┬──────┴──────┬──────┴──────┬──────┴──────┬──────┴─────┬──────┘
       │             │             │             │            │
       ▼             ▼             ▼             ▼            ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    Communication Layer                              │
├─────────────────────────────┬───────────────────────────────────────┤
│     REST API (Axios)        │      WebSocket (Socket.io)            │
│  - Authentication           │  - Real-time file updates             │
│  - CRUD operations          │  - File locking                       │
│  - Project management       │  - Terminal I/O                       │
│                             │  - Cursor positions                   │
└─────────────┬───────────────┴───────────────────┬───────────────────┘
              │                                   │
              ▼                                   ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     CodeX Backend (Node.js)                         │
│  - Express REST API                                                 │
│  - Socket.io Server                                                 │
│  - Docker Container Management                                      │
│  - MongoDB Database                                                 │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Quick Start Setup

### Installation

Let's create a new React TypeScript project with all required dependencies:

```bash
# Create new Vite React TypeScript project
npm create vite@latest codex-frontend -- --template react-ts

# Navigate to project
cd codex-frontend

# Install core dependencies
npm install axios socket.io-client @monaco-editor/react @xterm/xterm @xterm/addon-fit zustand react-router-dom

# Install TypeScript types
npm install -D @types/node

# Start development server
npm run dev
```

### Environment Configuration

Create a `.env` file in your project root:

```env
# API Configuration
VITE_API_BASE_URL=http://localhost:3000
VITE_WS_URL=http://localhost:3000

# Feature Flags
VITE_ENABLE_COLLABORATIVE_CURSORS=true
VITE_AUTO_SAVE_INTERVAL=5000
```

Create a TypeScript environment types file at `src/vite-env.d.ts`:

```typescript
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_WS_URL: string;
  readonly VITE_ENABLE_COLLABORATIVE_CURSORS: string;
  readonly VITE_AUTO_SAVE_INTERVAL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
```

---

## Project Structure

Organize your frontend code using a feature-based structure:

```
src/
├── api/
│   ├── client.ts              # Axios instance with interceptors
│   ├── auth.ts                # Authentication API calls
│   ├── teams.ts               # Team management API calls
│   ├── projects.ts            # Project management API calls
│   └── files.ts               # File operations API calls
├── components/
│   ├── auth/
│   │   ├── LoginForm.tsx      # Login component
│   │   ├── RegisterForm.tsx   # Registration component
│   │   └── ProtectedRoute.tsx # Route protection wrapper
│   ├── editor/
│   │   ├── CodeEditor.tsx     # Monaco editor wrapper
│   │   ├── EditorTabs.tsx     # Open file tabs
│   │   └── CollaborativeCursors.tsx
│   ├── fileTree/
│   │   ├── FileTree.tsx       # Main file tree component
│   │   ├── FileTreeItem.tsx   # Individual file/folder item
│   │   └── FileContextMenu.tsx
│   ├── terminal/
│   │   ├── Terminal.tsx       # Xterm.js wrapper
│   │   └── TerminalTabs.tsx   # Multiple terminal support
│   ├── teams/
│   │   ├── TeamList.tsx       # User's teams
│   │   ├── TeamCreate.tsx     # Create new team
│   │   └── TeamMembers.tsx    # Team member management
│   └── projects/
│       ├── ProjectList.tsx    # Team's projects
│       ├── ProjectCreate.tsx  # Create new project
│       └── ContainerStatus.tsx
├── hooks/
│   ├── useAuth.ts             # Authentication hook
│   ├── useSocket.ts           # WebSocket connection hook
│   ├── useProject.ts          # Current project hook
│   └── useFileTree.ts         # File tree operations hook
├── services/
│   ├── socket.ts              # Socket.io service
│   └── localStorage.ts        # Token storage utilities
├── store/
│   ├── authStore.ts           # Authentication state
│   ├── projectStore.ts        # Project state
│   ├── fileStore.ts           # File state
│   └── terminalStore.ts       # Terminal state
├── types/
│   ├── auth.ts                # Auth-related types
│   ├── project.ts             # Project types
│   ├── file.ts                # File types
│   └── socket.ts              # Socket event types
├── utils/
│   ├── fileHelpers.ts         # File utility functions
│   └── errorHandling.ts       # Error utilities
├── App.tsx
├── main.tsx
└── index.css
```

---

## Authentication Flow

### API Client Setup

Create a robust Axios client with automatic token management and error handling:

```typescript
// src/api/client.ts
import axios, { AxiosInstance, AxiosError, InternalAxiosRequestConfig } from 'axios';

// Types for API responses
export interface ApiResponse<T> {
  success?: boolean;
  message?: string;
  data?: T;
  error?: string;
}

export interface ApiError {
  error: string;
  field?: string;
  errors?: Array<{ msg: string; param: string }>;
}

// Create axios instance
const apiClient: AxiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor - Add JWT token to all requests
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = localStorage.getItem('token');
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: AxiosError) => {
    return Promise.reject(error);
  }
);

// Response interceptor - Handle errors globally
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiError>) => {
    // Handle 401 Unauthorized - Token expired or invalid
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      
      // Redirect to login if not already there
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    
    // Handle 403 Forbidden - Access denied
    if (error.response?.status === 403) {
      console.error('Access denied:', error.response.data?.error);
    }
    
    // Handle 500+ Server errors
    if (error.response?.status && error.response.status >= 500) {
      console.error('Server error:', error.response.data?.error || 'Internal server error');
    }
    
    return Promise.reject(error);
  }
);

export default apiClient;
```

### Authentication Types

```typescript
// src/types/auth.ts
export interface User {
  userId: string;
  email: string;
  username: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  username: string;
  password: string;
}

export interface AuthResponse {
  message: string;
  token: string;
  user: User;
}
```

### Authentication API Module

```typescript
// src/api/auth.ts
import apiClient from './client';
import type { LoginRequest, RegisterRequest, AuthResponse, User } from '../types/auth';

export const authApi = {
  /**
   * Register a new user
   */
  async register(data: RegisterRequest): Promise<AuthResponse> {
    const response = await apiClient.post<AuthResponse>('/api/auth/register', data);
    return response.data;
  },

  /**
   * Login user
   */
  async login(data: LoginRequest): Promise<AuthResponse> {
    const response = await apiClient.post<AuthResponse>('/api/auth/login', data);
    return response.data;
  },

  /**
   * Get current user info
   */
  async getMe(): Promise<{ user: User }> {
    const response = await apiClient.get<{ user: User }>('/api/auth/me');
    return response.data;
  },

  /**
   * Verify if token is still valid
   */
  async verifyToken(): Promise<boolean> {
    try {
      await apiClient.get('/api/auth/me');
      return true;
    } catch {
      return false;
    }
  },
};
```

### Authentication Store (Zustand)

```typescript
// src/store/authStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { authApi } from '../api/auth';
import type { User, LoginRequest, RegisterRequest } from '../types/auth';

interface AuthState {
  // State
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;

  // Actions
  login: (data: LoginRequest) => Promise<void>;
  register: (data: RegisterRequest) => Promise<void>;
  logout: () => void;
  verifyAuth: () => Promise<boolean>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      // Initial state
      user: null,
      token: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,

      // Login action
      login: async (data: LoginRequest) => {
        set({ isLoading: true, error: null });
        
        try {
          const response = await authApi.login(data);
          
          // Store token in localStorage for API client
          localStorage.setItem('token', response.token);
          
          set({
            user: response.user,
            token: response.token,
            isAuthenticated: true,
            isLoading: false,
            error: null,
          });
        } catch (error: any) {
          const errorMessage = error.response?.data?.error || 'Login failed';
          set({ 
            isLoading: false, 
            error: errorMessage,
            isAuthenticated: false,
          });
          throw new Error(errorMessage);
        }
      },

      // Register action
      register: async (data: RegisterRequest) => {
        set({ isLoading: true, error: null });
        
        try {
          const response = await authApi.register(data);
          
          localStorage.setItem('token', response.token);
          
          set({
            user: response.user,
            token: response.token,
            isAuthenticated: true,
            isLoading: false,
            error: null,
          });
        } catch (error: any) {
          const errorMessage = error.response?.data?.error || 'Registration failed';
          set({ 
            isLoading: false, 
            error: errorMessage,
          });
          throw new Error(errorMessage);
        }
      },

      // Logout action
      logout: () => {
        localStorage.removeItem('token');
        set({
          user: null,
          token: null,
          isAuthenticated: false,
          error: null,
        });
      },

      // Verify authentication on app load
      verifyAuth: async () => {
        const token = localStorage.getItem('token');
        
        if (!token) {
          set({ isAuthenticated: false });
          return false;
        }

        try {
          const { user } = await authApi.getMe();
          set({
            user,
            token,
            isAuthenticated: true,
          });
          return true;
        } catch {
          localStorage.removeItem('token');
          set({
            user: null,
            token: null,
            isAuthenticated: false,
          });
          return false;
        }
      },

      // Clear error
      clearError: () => set({ error: null }),
    }),
    {
      name: 'auth-storage',
      partialize: (state) => ({ 
        user: state.user, 
        token: state.token,
        isAuthenticated: state.isAuthenticated,
      }),
    }
  )
);
```

### Login Component (Complete)

```typescript
// src/components/auth/LoginForm.tsx
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

interface FormErrors {
  email?: string;
  password?: string;
  general?: string;
}

export const LoginForm: React.FC = () => {
  const navigate = useNavigate();
  const { login, isLoading, error, clearError } = useAuthStore();

  // Form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formErrors, setFormErrors] = useState<FormErrors>({});

  // Client-side validation
  const validateForm = (): boolean => {
    const errors: FormErrors = {};

    if (!email) {
      errors.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email = 'Invalid email format';
    }

    if (!password) {
      errors.password = 'Password is required';
    } else if (password.length < 6) {
      errors.password = 'Password must be at least 6 characters';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // Handle form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    if (!validateForm()) {
      return;
    }

    try {
      await login({ email, password });
      navigate('/dashboard');
    } catch (err) {
      // Error is already handled by the store
      console.error('Login failed:', err);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <h1>Welcome to CodeX</h1>
        <p className="subtitle">Sign in to your account</p>

        <form onSubmit={handleSubmit} className="login-form">
          {/* Email Field */}
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (formErrors.email) {
                  setFormErrors((prev) => ({ ...prev, email: undefined }));
                }
              }}
              placeholder="you@example.com"
              className={formErrors.email ? 'error' : ''}
              disabled={isLoading}
              autoComplete="email"
              autoFocus
            />
            {formErrors.email && (
              <span className="error-message">{formErrors.email}</span>
            )}
          </div>

          {/* Password Field */}
          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (formErrors.password) {
                  setFormErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
              placeholder="••••••••"
              className={formErrors.password ? 'error' : ''}
              disabled={isLoading}
              autoComplete="current-password"
            />
            {formErrors.password && (
              <span className="error-message">{formErrors.password}</span>
            )}
          </div>

          {/* API Error Display */}
          {error && (
            <div className="api-error">
              <span className="error-icon">⚠️</span>
              {error}
            </div>
          )}

          {/* Submit Button */}
          <button 
            type="submit" 
            className="submit-button"
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <span className="spinner"></span>
                Signing in...
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </form>

        {/* Register Link */}
        <p className="register-link">
          Don't have an account?{' '}
          <Link to="/register">Create one</Link>
        </p>
      </div>
    </div>
  );
};
```

### Registration Component

```typescript
// src/components/auth/RegisterForm.tsx
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

interface FormErrors {
  email?: string;
  username?: string;
  password?: string;
  confirmPassword?: string;
}

export const RegisterForm: React.FC = () => {
  const navigate = useNavigate();
  const { register, isLoading, error, clearError } = useAuthStore();

  const [formData, setFormData] = useState({
    email: '',
    username: '',
    password: '',
    confirmPassword: '',
  });
  const [formErrors, setFormErrors] = useState<FormErrors>({});

  const validateForm = (): boolean => {
    const errors: FormErrors = {};

    // Email validation
    if (!formData.email) {
      errors.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      errors.email = 'Invalid email format';
    }

    // Username validation
    if (!formData.username) {
      errors.username = 'Username is required';
    } else if (formData.username.length < 3) {
      errors.username = 'Username must be at least 3 characters';
    } else if (formData.username.length > 30) {
      errors.username = 'Username must be less than 30 characters';
    } else if (!/^[a-zA-Z0-9_]+$/.test(formData.username)) {
      errors.username = 'Username can only contain letters, numbers, and underscores';
    }

    // Password validation
    if (!formData.password) {
      errors.password = 'Password is required';
    } else if (formData.password.length < 6) {
      errors.password = 'Password must be at least 6 characters';
    }

    // Confirm password
    if (formData.password !== formData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleChange = (field: keyof typeof formData) => (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    setFormData((prev) => ({ ...prev, [field]: e.target.value }));
    if (formErrors[field as keyof FormErrors]) {
      setFormErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    if (!validateForm()) return;

    try {
      await register({
        email: formData.email,
        username: formData.username,
        password: formData.password,
      });
      navigate('/dashboard');
    } catch (err) {
      console.error('Registration failed:', err);
    }
  };

  return (
    <div className="register-container">
      <div className="register-card">
        <h1>Create Account</h1>
        <p className="subtitle">Join CodeX and start collaborating</p>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={formData.email}
              onChange={handleChange('email')}
              placeholder="you@example.com"
              className={formErrors.email ? 'error' : ''}
              disabled={isLoading}
            />
            {formErrors.email && <span className="error-message">{formErrors.email}</span>}
          </div>

          <div className="form-group">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              type="text"
              value={formData.username}
              onChange={handleChange('username')}
              placeholder="johndoe"
              className={formErrors.username ? 'error' : ''}
              disabled={isLoading}
            />
            {formErrors.username && <span className="error-message">{formErrors.username}</span>}
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={formData.password}
              onChange={handleChange('password')}
              placeholder="••••••••"
              className={formErrors.password ? 'error' : ''}
              disabled={isLoading}
            />
            {formErrors.password && <span className="error-message">{formErrors.password}</span>}
          </div>

          <div className="form-group">
            <label htmlFor="confirmPassword">Confirm Password</label>
            <input
              id="confirmPassword"
              type="password"
              value={formData.confirmPassword}
              onChange={handleChange('confirmPassword')}
              placeholder="••••••••"
              className={formErrors.confirmPassword ? 'error' : ''}
              disabled={isLoading}
            />
            {formErrors.confirmPassword && (
              <span className="error-message">{formErrors.confirmPassword}</span>
            )}
          </div>

          {error && (
            <div className="api-error">
              <span className="error-icon">⚠️</span>
              {error}
            </div>
          )}

          <button type="submit" className="submit-button" disabled={isLoading}>
            {isLoading ? 'Creating account...' : 'Create Account'}
          </button>
        </form>

        <p className="login-link">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
};
```

### Protected Routes

```typescript
// src/components/auth/ProtectedRoute.tsx
import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const location = useLocation();
  const { isAuthenticated, verifyAuth } = useAuthStore();
  const [isVerifying, setIsVerifying] = useState(true);

  useEffect(() => {
    const checkAuth = async () => {
      await verifyAuth();
      setIsVerifying(false);
    };
    checkAuth();
  }, [verifyAuth]);

  // Show loading while verifying
  if (isVerifying) {
    return (
      <div className="loading-screen">
        <div className="spinner-large"></div>
        <p>Loading...</p>
      </div>
    );
  }

  // Redirect to login if not authenticated
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
};
```

### App Router Setup

```typescript
// src/App.tsx
import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LoginForm } from './components/auth/LoginForm';
import { RegisterForm } from './components/auth/RegisterForm';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { Dashboard } from './components/Dashboard';
import { ProjectWorkspace } from './components/ProjectWorkspace';

const App: React.FC = () => {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public routes */}
        <Route path="/login" element={<LoginForm />} />
        <Route path="/register" element={<RegisterForm />} />

        {/* Protected routes */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/project/:projectId"
          element={
            <ProtectedRoute>
              <ProjectWorkspace />
            </ProtectedRoute>
          }
        />

        {/* Default redirect */}
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </BrowserRouter>
  );
};

export default App;
```

---

## Team & Project Management

### Types

```typescript
// src/types/project.ts
export interface Team {
  teamId: string;
  name: string;
  members: TeamMember[];
  projects: string[];
  createdAt: string;
  lastActive: string;
}

export interface TeamMember {
  userId: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
  username?: string;
  email?: string;
}

export interface Project {
  projectId: string;
  name: string;
  type: 'python' | 'nodejs' | 'nextjs';
  teamId: string;
  createdBy: string;
  createdAt: string;
  lastAccessed: string;
  container: ContainerInfo;
}

export interface ContainerInfo {
  containerId: string | null;
  containerName: string | null;
  imageName: string | null;
  status: 'creating' | 'running' | 'paused' | 'stopped' | 'error';
  hostPort: number | null;
  internalPort: number | null;
  error: string | null;
}

export interface CreateTeamRequest {
  name: string;
}

export interface CreateProjectRequest {
  name: string;
  teamId: string;
  type?: 'python' | 'nodejs' | 'nextjs';
}

export interface AddMemberRequest {
  userEmail: string;
  role?: 'member' | 'admin';
}
```

### Teams API

```typescript
// src/api/teams.ts
import apiClient from './client';
import type { Team, CreateTeamRequest, AddMemberRequest, TeamMember } from '../types/project';

export const teamsApi = {
  /**
   * Get all teams for the current user
   */
  async getTeams(): Promise<{ teams: Team[] }> {
    const response = await apiClient.get<{ teams: Team[] }>('/api/teams');
    return response.data;
  },

  /**
   * Get a specific team by ID
   */
  async getTeam(teamId: string): Promise<{ team: Team }> {
    const response = await apiClient.get<{ team: Team }>(`/api/teams/${teamId}`);
    return response.data;
  },

  /**
   * Create a new team
   */
  async createTeam(data: CreateTeamRequest): Promise<{ message: string; team: Team }> {
    const response = await apiClient.post<{ message: string; team: Team }>('/api/teams', data);
    return response.data;
  },

  /**
   * Add a member to a team
   */
  async addMember(teamId: string, data: AddMemberRequest): Promise<{ message: string; member: TeamMember }> {
    const response = await apiClient.post<{ message: string; member: TeamMember }>(
      `/api/teams/${teamId}/members`,
      data
    );
    return response.data;
  },

  /**
   * Remove a member from a team
   */
  async removeMember(teamId: string, userId: string): Promise<{ message: string }> {
    const response = await apiClient.delete<{ message: string }>(
      `/api/teams/${teamId}/members/${userId}`
    );
    return response.data;
  },

  /**
   * Update member role
   */
  async updateMemberRole(
    teamId: string,
    userId: string,
    role: 'member' | 'admin'
  ): Promise<{ message: string }> {
    const response = await apiClient.patch<{ message: string }>(
      `/api/teams/${teamId}/members/${userId}`,
      { role }
    );
    return response.data;
  },
};
```

### Projects API

```typescript
// src/api/projects.ts
import apiClient from './client';
import type { Project, CreateProjectRequest } from '../types/project';

export const projectsApi = {
  /**
   * Get all projects (optionally filtered by team)
   */
  async getProjects(teamId?: string): Promise<{ projects: Project[] }> {
    const params = teamId ? { teamId } : {};
    const response = await apiClient.get<{ projects: Project[] }>('/api/projects', { params });
    return response.data;
  },

  /**
   * Get a specific project
   */
  async getProject(projectId: string): Promise<{ project: Project }> {
    const response = await apiClient.get<{ project: Project }>(`/api/projects/${projectId}`);
    return response.data;
  },

  /**
   * Create a new project
   */
  async createProject(data: CreateProjectRequest): Promise<{ message: string; project: Project }> {
    const response = await apiClient.post<{ message: string; project: Project }>(
      '/api/projects',
      data
    );
    return response.data;
  },

  /**
   * Start a project's container
   */
  async startProject(projectId: string): Promise<{ 
    message: string; 
    containerId: string;
    hostPort: number;
    status: string;
  }> {
    const response = await apiClient.post(`/api/projects/${projectId}/start`);
    return response.data;
  },

  /**
   * Pause a project's container
   */
  async pauseProject(projectId: string): Promise<{ message: string }> {
    const response = await apiClient.post<{ message: string }>(`/api/projects/${projectId}/pause`);
    return response.data;
  },

  /**
   * Stop a project's container
   */
  async stopProject(projectId: string): Promise<{ message: string }> {
    const response = await apiClient.post<{ message: string }>(`/api/projects/${projectId}/stop`);
    return response.data;
  },

  /**
   * Delete a project
   */
  async deleteProject(projectId: string): Promise<{ message: string }> {
    const response = await apiClient.delete<{ message: string }>(`/api/projects/${projectId}`);
    return response.data;
  },
};
```

### Team Creation Component

```typescript
// src/components/teams/TeamCreate.tsx
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { teamsApi } from '../../api/teams';

export const TeamCreate: React.FC = () => {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 3) {
      setError('Team name must be at least 3 characters');
      return;
    }

    setIsLoading(true);

    try {
      const { team } = await teamsApi.createTeam({ name: name.trim() });
      navigate(`/team/${team.teamId}`);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to create team');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="team-create">
      <h2>Create New Team</h2>
      
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="teamName">Team Name</label>
          <input
            id="teamName"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My Awesome Team"
            disabled={isLoading}
            autoFocus
          />
        </div>

        {error && <div className="error-message">{error}</div>}

        <div className="form-actions">
          <button type="button" onClick={() => navigate(-1)} disabled={isLoading}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={isLoading || !name.trim()}>
            {isLoading ? 'Creating...' : 'Create Team'}
          </button>
        </div>
      </form>
    </div>
  );
};
```

### Project Creation Component

```typescript
// src/components/projects/ProjectCreate.tsx
import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { projectsApi } from '../../api/projects';

type ProjectType = 'python' | 'nodejs' | 'nextjs';

const PROJECT_TYPES: { value: ProjectType; label: string; description: string }[] = [
  { 
    value: 'python', 
    label: 'Python', 
    description: 'Python 3.11 with pip. Great for scripts, APIs (Flask/FastAPI), and data science.'
  },
  { 
    value: 'nodejs', 
    label: 'Node.js', 
    description: 'Node.js 20 with npm. Perfect for Express APIs and JavaScript applications.'
  },
  { 
    value: 'nextjs', 
    label: 'Next.js', 
    description: 'React with Next.js 14. Full-stack React applications with server components.'
  },
];

export const ProjectCreate: React.FC = () => {
  const navigate = useNavigate();
  const { teamId } = useParams<{ teamId: string }>();
  
  const [name, setName] = useState('');
  const [type, setType] = useState<ProjectType>('nodejs');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!teamId) {
      setError('No team selected');
      return;
    }

    if (name.trim().length < 1) {
      setError('Project name is required');
      return;
    }

    setIsLoading(true);

    try {
      const { project } = await projectsApi.createProject({
        name: name.trim(),
        teamId,
        type,
      });

      // Navigate to the new project workspace
      navigate(`/project/${project.projectId}`);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to create project');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="project-create">
      <h2>Create New Project</h2>
      
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="projectName">Project Name</label>
          <input
            id="projectName"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="my-awesome-project"
            disabled={isLoading}
            autoFocus
          />
        </div>

        <div className="form-group">
          <label>Project Type</label>
          <div className="project-type-selector">
            {PROJECT_TYPES.map((pt) => (
              <div
                key={pt.value}
                className={`project-type-option ${type === pt.value ? 'selected' : ''}`}
                onClick={() => !isLoading && setType(pt.value)}
              >
                <div className="type-header">
                  <input
                    type="radio"
                    name="projectType"
                    value={pt.value}
                    checked={type === pt.value}
                    onChange={() => setType(pt.value)}
                    disabled={isLoading}
                  />
                  <span className="type-label">{pt.label}</span>
                </div>
                <p className="type-description">{pt.description}</p>
              </div>
            ))}
          </div>
        </div>

        {error && <div className="error-message">{error}</div>}

        {isLoading && (
          <div className="loading-indicator">
            <div className="spinner"></div>
            <p>Creating project and setting up container...</p>
            <p className="hint">This may take up to 30 seconds</p>
          </div>
        )}

        <div className="form-actions">
          <button type="button" onClick={() => navigate(-1)} disabled={isLoading}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={isLoading || !name.trim()}>
            {isLoading ? 'Creating...' : 'Create Project'}
          </button>
        </div>
      </form>
    </div>
  );
};
```

---

## File System Interface

### File Types

```typescript
// src/types/file.ts
export interface FileTreeNode {
  name: string;
  type: 'file' | 'directory';
  path: string;
  children?: FileTreeNode[];
  size?: number;
  extension?: string;
}

export interface FileContent {
  filepath: string;
  content: string;
  size: number;
  encoding?: string;
  mimeType?: string;
}

export interface FileLock {
  filename: string;
  lockedBy: string;
  lockedByUsername?: string;
  timestamp: string;
}

export interface OpenFile {
  path: string;
  content: string;
  originalContent: string;
  isDirty: boolean;
  isLocked: boolean;
  lockedByMe: boolean;
  language: string;
}
```

### Files API

```typescript
// src/api/files.ts
import apiClient from './client';
import type { FileTreeNode, FileContent } from '../types/file';

export const filesApi = {
  /**
   * Get file tree for a project
   */
  async getFileTree(projectId: string): Promise<{ tree: FileTreeNode }> {
    const response = await apiClient.get<{ tree: FileTreeNode }>(
      `/api/files/${projectId}/tree`
    );
    return response.data;
  },

  /**
   * Read file content
   */
  async readFile(projectId: string, filepath: string): Promise<FileContent> {
    const response = await apiClient.get<FileContent>(
      `/api/files/${projectId}/read`,
      { params: { filepath } }
    );
    return response.data;
  },

  /**
   * Write file content
   */
  async writeFile(
    projectId: string,
    filepath: string,
    content: string
  ): Promise<{ message: string; filepath: string; size: number }> {
    const response = await apiClient.post(`/api/files/${projectId}/write`, {
      filepath,
      content,
    });
    return response.data;
  },

  /**
   * Create a new file or directory
   */
  async createFile(
    projectId: string,
    filepath: string,
    type: 'file' | 'directory',
    content?: string
  ): Promise<{ message: string; path: string }> {
    const response = await apiClient.post(`/api/files/${projectId}/create`, {
      filepath,
      type,
      content,
    });
    return response.data;
  },

  /**
   * Delete a file or directory
   */
  async deleteFile(projectId: string, filepath: string): Promise<{ message: string }> {
    const response = await apiClient.delete(`/api/files/${projectId}/delete`, {
      data: { filepath },
    });
    return response.data;
  },

  /**
   * Rename/move a file or directory
   */
  async renameFile(
    projectId: string,
    oldPath: string,
    newPath: string
  ): Promise<{ message: string }> {
    const response = await apiClient.post(`/api/files/${projectId}/rename`, {
      oldPath,
      newPath,
    });
    return response.data;
  },
};
```

### Monaco Editor Integration

```typescript
// src/components/editor/CodeEditor.tsx
import React, { useRef, useEffect, useCallback } from 'react';
import Editor, { OnMount, OnChange } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { useFileStore } from '../../store/fileStore';
import { useSocketStore } from '../../store/socketStore';

interface CodeEditorProps {
  projectId: string;
  filepath: string;
  content: string;
  language: string;
  isReadOnly?: boolean;
  onContentChange?: (content: string) => void;
}

// Map file extensions to Monaco language IDs
const getLanguageFromPath = (filepath: string): string => {
  const ext = filepath.split('.').pop()?.toLowerCase();
  const languageMap: Record<string, string> = {
    js: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    py: 'python',
    json: 'json',
    md: 'markdown',
    html: 'html',
    css: 'css',
    scss: 'scss',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    sql: 'sql',
    sh: 'shell',
    bash: 'shell',
    dockerfile: 'dockerfile',
    go: 'go',
    rs: 'rust',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    h: 'c',
    hpp: 'cpp',
  };
  return languageMap[ext || ''] || 'plaintext';
};

export const CodeEditor: React.FC<CodeEditorProps> = ({
  projectId,
  filepath,
  content,
  language,
  isReadOnly = false,
  onContentChange,
}) => {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const { socket } = useSocketStore();
  const { markFileDirty, saveFile } = useFileStore();
  
  // Debounce timer for auto-save
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  
  // Broadcast cursor position to other users
  const broadcastCursorPosition = useCallback(() => {
    if (!editorRef.current || !socket) return;
    
    const position = editorRef.current.getPosition();
    const selection = editorRef.current.getSelection();
    
    if (position) {
      socket.emit('cursor-position', {
        filename: filepath,
        line: position.lineNumber,
        column: position.column,
        selection: selection ? {
          startLine: selection.startLineNumber,
          startColumn: selection.startColumn,
          endLine: selection.endLineNumber,
          endColumn: selection.endColumn,
        } : null,
      });
    }
  }, [socket, filepath]);

  // Handle editor mount
  const handleEditorMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    
    // Set editor options
    editor.updateOptions({
      fontSize: 14,
      fontFamily: "'Fira Code', 'Cascadia Code', Consolas, monospace",
      fontLigatures: true,
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      tabSize: 2,
      wordWrap: 'on',
      lineNumbers: 'on',
      renderWhitespace: 'selection',
      bracketPairColorization: { enabled: true },
    });

    // Track cursor position changes
    editor.onDidChangeCursorPosition(() => {
      broadcastCursorPosition();
    });

    // Keyboard shortcut: Ctrl/Cmd + S to save
    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      const currentContent = editor.getValue();
      saveFile(projectId, filepath, currentContent);
    });

    // Focus the editor
    editor.focus();
  };

  // Handle content changes
  const handleEditorChange: OnChange = (value) => {
    if (value === undefined) return;
    
    // Mark file as dirty
    markFileDirty(filepath);
    
    // Notify parent component
    onContentChange?.(value);
    
    // Broadcast typing indicator
    socket?.emit('typing', { filename: filepath, isTyping: true });
    
    // Clear existing save timeout
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    
    // Auto-save after 5 seconds of inactivity
    const autoSaveInterval = parseInt(import.meta.env.VITE_AUTO_SAVE_INTERVAL || '5000');
    saveTimeoutRef.current = setTimeout(() => {
      socket?.emit('typing', { filename: filepath, isTyping: false });
      // Auto-save is handled by the file store
    }, autoSaveInterval);

    // Broadcast file edit to other users (for real-time collaboration)
    socket?.emit('file-edit', {
      filename: filepath,
      content: value,
    });
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, []);

  // Update content when it changes externally
  useEffect(() => {
    if (editorRef.current) {
      const currentValue = editorRef.current.getValue();
      if (currentValue !== content) {
        // Preserve cursor position when updating content
        const position = editorRef.current.getPosition();
        editorRef.current.setValue(content);
        if (position) {
          editorRef.current.setPosition(position);
        }
      }
    }
  }, [content]);

  const detectedLanguage = language || getLanguageFromPath(filepath);

  return (
    <div className="code-editor-container">
      <Editor
        height="100%"
        language={detectedLanguage}
        value={content}
        theme="vs-dark"
        onMount={handleEditorMount}
        onChange={handleEditorChange}
        options={{
          readOnly: isReadOnly,
          domReadOnly: isReadOnly,
        }}
        loading={
          <div className="editor-loading">
            <div className="spinner"></div>
            <p>Loading editor...</p>
          </div>
        }
      />
    </div>
  );
};
```

### File Tree Component

```typescript
// src/components/fileTree/FileTree.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useSocketStore } from '../../store/socketStore';
import { useFileStore } from '../../store/fileStore';
import { FileTreeItem } from './FileTreeItem';
import { FileContextMenu, ContextMenuAction } from './FileContextMenu';
import type { FileTreeNode } from '../../types/file';

interface FileTreeProps {
  projectId: string;
  onFileSelect: (filepath: string) => void;
}

export const FileTree: React.FC<FileTreeProps> = ({ projectId, onFileSelect }) => {
  const { socket } = useSocketStore();
  const { fileTree, setFileTree, lockedFiles } = useFileStore();
  
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['/']));
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    path: string;
    type: 'file' | 'directory';
  } | null>(null);
  const [isCreating, setIsCreating] = useState<{
    parentPath: string;
    type: 'file' | 'directory';
  } | null>(null);

  // Request file tree on mount
  useEffect(() => {
    if (socket) {
      socket.emit('get-file-tree', { projectId });
    }
  }, [socket, projectId]);

  // Listen for file tree updates
  useEffect(() => {
    if (!socket) return;

    const handleFileTree = (data: { tree: FileTreeNode }) => {
      setFileTree(data.tree);
    };

    const handleFileCreated = (data: { path: string; type: string }) => {
      // Refresh tree after file creation
      socket.emit('get-file-tree', { projectId });
      // Auto-expand parent folder
      const parentPath = data.path.split('/').slice(0, -1).join('/') || '/';
      setExpandedFolders((prev) => new Set([...prev, parentPath]));
    };

    const handleFileDeleted = () => {
      socket.emit('get-file-tree', { projectId });
    };

    const handleFileRenamed = () => {
      socket.emit('get-file-tree', { projectId });
    };

    socket.on('file-tree', handleFileTree);
    socket.on('file-created', handleFileCreated);
    socket.on('file-deleted', handleFileDeleted);
    socket.on('file-renamed', handleFileRenamed);

    return () => {
      socket.off('file-tree', handleFileTree);
      socket.off('file-created', handleFileCreated);
      socket.off('file-deleted', handleFileDeleted);
      socket.off('file-renamed', handleFileRenamed);
    };
  }, [socket, projectId, setFileTree]);

  // Toggle folder expansion
  const toggleFolder = useCallback((path: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  // Handle file click
  const handleFileClick = useCallback((filepath: string) => {
    setSelectedPath(filepath);
    onFileSelect(filepath);
  }, [onFileSelect]);

  // Handle right-click context menu
  const handleContextMenu = useCallback((
    e: React.MouseEvent,
    path: string,
    type: 'file' | 'directory'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, path, type });
  }, []);

  // Close context menu
  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // Handle context menu actions
  const handleContextMenuAction = useCallback((action: ContextMenuAction) => {
    if (!contextMenu || !socket) return;

    const { path, type } = contextMenu;

    switch (action) {
      case 'newFile':
        setIsCreating({ 
          parentPath: type === 'directory' ? path : path.split('/').slice(0, -1).join('/'),
          type: 'file'
        });
        if (type === 'directory') {
          setExpandedFolders((prev) => new Set([...prev, path]));
        }
        break;

      case 'newFolder':
        setIsCreating({
          parentPath: type === 'directory' ? path : path.split('/').slice(0, -1).join('/'),
          type: 'directory'
        });
        if (type === 'directory') {
          setExpandedFolders((prev) => new Set([...prev, path]));
        }
        break;

      case 'rename':
        // Handle rename - would open an inline rename input
        const newName = prompt('Enter new name:', path.split('/').pop());
        if (newName && newName !== path.split('/').pop()) {
          const parentPath = path.split('/').slice(0, -1).join('/');
          const newPath = parentPath ? `${parentPath}/${newName}` : newName;
          socket.emit('rename-file', { oldPath: path, newPath });
        }
        break;

      case 'delete':
        if (confirm(`Are you sure you want to delete "${path.split('/').pop()}"?`)) {
          socket.emit('delete-file', { path });
        }
        break;

      case 'refresh':
        socket.emit('get-file-tree', { projectId });
        break;
    }

    closeContextMenu();
  }, [contextMenu, socket, projectId, closeContextMenu]);

  // Handle creating new file/folder
  const handleCreate = useCallback((name: string) => {
    if (!isCreating || !socket || !name.trim()) {
      setIsCreating(null);
      return;
    }

    const fullPath = isCreating.parentPath 
      ? `${isCreating.parentPath}/${name.trim()}`
      : name.trim();

    socket.emit('create-file', {
      path: fullPath,
      type: isCreating.type,
      content: '',
    });

    setIsCreating(null);
  }, [isCreating, socket]);

  // Render file tree recursively
  const renderTree = (node: FileTreeNode, depth: number = 0): React.ReactNode => {
    if (!node) return null;

    const isExpanded = expandedFolders.has(node.path);
    const isSelected = selectedPath === node.path;
    const isLocked = lockedFiles.has(node.path);

    return (
      <div key={node.path}>
        <FileTreeItem
          node={node}
          depth={depth}
          isExpanded={isExpanded}
          isSelected={isSelected}
          isLocked={isLocked}
          onToggle={() => node.type === 'directory' && toggleFolder(node.path)}
          onClick={() => node.type === 'file' && handleFileClick(node.path)}
          onContextMenu={(e) => handleContextMenu(e, node.path, node.type)}
        />

        {/* Render children if directory is expanded */}
        {node.type === 'directory' && isExpanded && node.children && (
          <div className="file-tree-children">
            {/* Show creation input if creating in this folder */}
            {isCreating && isCreating.parentPath === node.path && (
              <div className="file-tree-new-item" style={{ paddingLeft: `${(depth + 1) * 16 + 8}px` }}>
                <span className="file-icon">
                  {isCreating.type === 'directory' ? '📁' : '📄'}
                </span>
                <input
                  type="text"
                  autoFocus
                  placeholder={isCreating.type === 'directory' ? 'folder name' : 'filename.ext'}
                  onBlur={(e) => handleCreate(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreate(e.currentTarget.value);
                    if (e.key === 'Escape') setIsCreating(null);
                  }}
                />
              </div>
            )}
            
            {/* Render child nodes */}
            {node.children
              .sort((a, b) => {
                // Folders first, then files
                if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
                return a.name.localeCompare(b.name);
              })
              .map((child) => renderTree(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  // Close context menu on click outside
  useEffect(() => {
    const handleClick = () => closeContextMenu();
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [closeContextMenu]);

  return (
    <div className="file-tree">
      <div className="file-tree-header">
        <span>Explorer</span>
        <div className="file-tree-actions">
          <button
            title="New File"
            onClick={() => setIsCreating({ parentPath: '', type: 'file' })}
          >
            📄+
          </button>
          <button
            title="New Folder"
            onClick={() => setIsCreating({ parentPath: '', type: 'directory' })}
          >
            📁+
          </button>
          <button
            title="Refresh"
            onClick={() => socket?.emit('get-file-tree', { projectId })}
          >
            🔄
          </button>
        </div>
      </div>

      <div className="file-tree-content" onContextMenu={(e) => handleContextMenu(e, '', 'directory')}>
        {fileTree ? renderTree(fileTree) : (
          <div className="file-tree-loading">
            <div className="spinner"></div>
            <p>Loading files...</p>
          </div>
        )}
      </div>

      {/* Context Menu */}
      {contextMenu && (
        <FileContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          isDirectory={contextMenu.type === 'directory'}
          onAction={handleContextMenuAction}
          onClose={closeContextMenu}
        />
      )}
    </div>
  );
};
```

### File Tree Item Component

```typescript
// src/components/fileTree/FileTreeItem.tsx
import React from 'react';
import type { FileTreeNode } from '../../types/file';

interface FileTreeItemProps {
  node: FileTreeNode;
  depth: number;
  isExpanded: boolean;
  isSelected: boolean;
  isLocked: boolean;
  onToggle: () => void;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

// Get icon based on file type/extension
const getFileIcon = (node: FileTreeNode): string => {
  if (node.type === 'directory') {
    return '📁';
  }

  const ext = node.name.split('.').pop()?.toLowerCase();
  const iconMap: Record<string, string> = {
    js: '🟨',
    jsx: '⚛️',
    ts: '🔷',
    tsx: '⚛️',
    py: '🐍',
    json: '📋',
    md: '📝',
    html: '🌐',
    css: '🎨',
    scss: '🎨',
    yaml: '⚙️',
    yml: '⚙️',
    env: '🔐',
    gitignore: '📛',
    dockerfile: '🐳',
    lock: '🔒',
  };

  return iconMap[ext || ''] || '📄';
};

export const FileTreeItem: React.FC<FileTreeItemProps> = ({
  node,
  depth,
  isExpanded,
  isSelected,
  isLocked,
  onToggle,
  onClick,
  onContextMenu,
}) => {
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (node.type === 'directory') {
      onToggle();
    } else {
      onClick();
    }
  };

  const paddingLeft = depth * 16 + 8;

  return (
    <div
      className={`file-tree-item ${isSelected ? 'selected' : ''} ${node.type}`}
      style={{ paddingLeft: `${paddingLeft}px` }}
      onClick={handleClick}
      onContextMenu={onContextMenu}
      onDoubleClick={() => node.type === 'file' && onClick()}
    >
      {/* Expand/collapse indicator for directories */}
      {node.type === 'directory' && (
        <span className={`expand-icon ${isExpanded ? 'expanded' : ''}`}>
          ▶
        </span>
      )}

      {/* File/folder icon */}
      <span className="file-icon">
        {getFileIcon(node)}
      </span>

      {/* File/folder name */}
      <span className="file-name" title={node.path}>
        {node.name}
      </span>

      {/* Lock indicator */}
      {isLocked && (
        <span className="lock-indicator" title="File is locked by another user">
          🔒
        </span>
      )}
    </div>
  );
};
```

---

## Real-Time Collaboration

### WebSocket Service

```typescript
// src/services/socket.ts
import { io, Socket } from 'socket.io-client';

class SocketService {
  private socket: Socket | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;

  connect(token: string): Socket {
    if (this.socket?.connected) {
      return this.socket;
    }

    this.socket = io(import.meta.env.VITE_WS_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: this.maxReconnectAttempts,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });

    this.setupListeners();
    return this.socket;
  }

  private setupListeners(): void {
    if (!this.socket) return;

    this.socket.on('connect', () => {
      console.log('WebSocket connected');
      this.reconnectAttempts = 0;
    });

    this.socket.on('disconnect', (reason) => {
      console.log('WebSocket disconnected:', reason);
    });

    this.socket.on('connect_error', (error) => {
      console.error('WebSocket connection error:', error);
      this.reconnectAttempts++;
      
      if (this.reconnectAttempts >= this.maxReconnectAttempts) {
        console.error('Max reconnection attempts reached');
      }
    });

    this.socket.on('error', (error) => {
      console.error('WebSocket error:', error);
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  // Emit with acknowledgment
  emit<T>(event: string, data?: any): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) {
        reject(new Error('Socket not connected'));
        return;
      }

      const timeout = setTimeout(() => {
        reject(new Error('Socket emit timeout'));
      }, 10000);

      this.socket.emit(event, data, (response: T) => {
        clearTimeout(timeout);
        resolve(response);
      });
    });
  }
}

export const socketService = new SocketService();
```

### Socket Store

```typescript
// src/store/socketStore.ts
import { create } from 'zustand';
import { Socket } from 'socket.io-client';
import { socketService } from '../services/socket';

interface ActiveUser {
  userId: string;
  username: string;
  currentFile?: string;
  cursorPosition?: {
    line: number;
    column: number;
  };
}

interface SocketState {
  socket: Socket | null;
  isConnected: boolean;
  currentRoom: string | null;
  activeUsers: ActiveUser[];

  // Actions
  connect: (token: string) => void;
  disconnect: () => void;
  joinProject: (teamId: string, projectId: string) => void;
  leaveProject: () => void;
  setActiveUsers: (users: ActiveUser[]) => void;
  updateUserCursor: (userId: string, position: { line: number; column: number; filename: string }) => void;
}

export const useSocketStore = create<SocketState>((set, get) => ({
  socket: null,
  isConnected: false,
  currentRoom: null,
  activeUsers: [],

  connect: (token: string) => {
    const socket = socketService.connect(token);
    
    socket.on('connect', () => {
      set({ isConnected: true });
    });

    socket.on('disconnect', () => {
      set({ isConnected: false });
    });

    socket.on('user-joined', (data: { userId: string; username: string }) => {
      set((state) => ({
        activeUsers: [...state.activeUsers, { userId: data.userId, username: data.username }],
      }));
    });

    socket.on('user-left', (data: { userId: string }) => {
      set((state) => ({
        activeUsers: state.activeUsers.filter((u) => u.userId !== data.userId),
      }));
    });

    socket.on('user-cursor', (data: { userId: string; filename: string; line: number; column: number }) => {
      get().updateUserCursor(data.userId, {
        line: data.line,
        column: data.column,
        filename: data.filename,
      });
    });

    set({ socket });
  },

  disconnect: () => {
    socketService.disconnect();
    set({ socket: null, isConnected: false, currentRoom: null, activeUsers: [] });
  },

  joinProject: (teamId: string, projectId: string) => {
    const { socket } = get();
    if (!socket) return;

    socket.emit('join-project', { teamId, projectId });
    
    socket.once('joined-project', (data: { projectId: string; teamId: string }) => {
      set({ currentRoom: `${data.teamId}-${data.projectId}` });
    });
  },

  leaveProject: () => {
    const { socket, currentRoom } = get();
    if (!socket || !currentRoom) return;

    socket.emit('leave-project');
    set({ currentRoom: null, activeUsers: [] });
  },

  setActiveUsers: (users: ActiveUser[]) => {
    set({ activeUsers: users });
  },

  updateUserCursor: (userId: string, position: { line: number; column: number; filename: string }) => {
    set((state) => ({
      activeUsers: state.activeUsers.map((user) =>
        user.userId === userId
          ? { ...user, currentFile: position.filename, cursorPosition: { line: position.line, column: position.column } }
          : user
      ),
    }));
  },
}));
```

### File Locking Hook

```typescript
// src/hooks/useFileLock.ts
import { useState, useEffect, useCallback } from 'react';
import { useSocketStore } from '../store/socketStore';

interface FileLockState {
  isLocked: boolean;
  lockedByMe: boolean;
  lockedBy: string | null;
  lockedByUsername: string | null;
}

export const useFileLock = (projectId: string, filepath: string) => {
  const { socket } = useSocketStore();
  const [lockState, setLockState] = useState<FileLockState>({
    isLocked: false,
    lockedByMe: false,
    lockedBy: null,
    lockedByUsername: null,
  });
  const [isAcquiring, setIsAcquiring] = useState(false);

  // Listen for lock events
  useEffect(() => {
    if (!socket) return;

    const handleFileOpened = (data: { filename: string; userId: string; username: string }) => {
      if (data.filename === filepath) {
        setLockState({
          isLocked: true,
          lockedByMe: data.userId === socket.id,
          lockedBy: data.userId,
          lockedByUsername: data.username,
        });
      }
    };

    const handleFileClosed = (data: { filename: string }) => {
      if (data.filename === filepath) {
        setLockState({
          isLocked: false,
          lockedByMe: false,
          lockedBy: null,
          lockedByUsername: null,
        });
      }
    };

    const handleFileLocked = (data: { filename: string; lockedBy: string; message: string }) => {
      if (data.filename === filepath) {
        setLockState((prev) => ({
          ...prev,
          isLocked: true,
          lockedByMe: false,
          lockedBy: data.lockedBy,
        }));
        setIsAcquiring(false);
      }
    };

    socket.on('file-opened', handleFileOpened);
    socket.on('file-closed', handleFileClosed);
    socket.on('file-locked', handleFileLocked);

    return () => {
      socket.off('file-opened', handleFileOpened);
      socket.off('file-closed', handleFileClosed);
      socket.off('file-locked', handleFileLocked);
    };
  }, [socket, filepath]);

  // Acquire lock
  const acquireLock = useCallback(async (): Promise<boolean> => {
    if (!socket || lockState.isLocked) return false;

    setIsAcquiring(true);

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        setIsAcquiring(false);
        resolve(false);
      }, 5000);

      socket.emit('open-file', { filename: filepath, projectId });

      socket.once('file-opened', (data: { filename: string; userId: string }) => {
        clearTimeout(timeout);
        setIsAcquiring(false);
        
        if (data.filename === filepath) {
          setLockState({
            isLocked: true,
            lockedByMe: true,
            lockedBy: data.userId,
            lockedByUsername: null,
          });
          resolve(true);
        }
      });

      socket.once('file-locked', (data: { filename: string }) => {
        clearTimeout(timeout);
        setIsAcquiring(false);
        
        if (data.filename === filepath) {
          resolve(false);
        }
      });
    });
  }, [socket, filepath, projectId, lockState.isLocked]);

  // Release lock
  const releaseLock = useCallback(() => {
    if (!socket || !lockState.lockedByMe) return;

    socket.emit('close-file', { filename: filepath });
    setLockState({
      isLocked: false,
      lockedByMe: false,
      lockedBy: null,
      lockedByUsername: null,
    });
  }, [socket, filepath, lockState.lockedByMe]);

  return {
    ...lockState,
    isAcquiring,
    acquireLock,
    releaseLock,
  };
};
```

---

## Terminal Integration

### Xterm.js Setup

```typescript
// src/components/terminal/Terminal.tsx
import React, { useRef, useEffect, useCallback } from 'react';
import { Terminal as XTerminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { useSocketStore } from '../../store/socketStore';
import '@xterm/xterm/css/xterm.css';

interface TerminalProps {
  projectId: string;
}

export const Terminal: React.FC<TerminalProps> = ({ projectId }) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const { socket } = useSocketStore();
  const commandBufferRef = useRef<string>('');

  // Initialize terminal
  useEffect(() => {
    if (!terminalRef.current) return;

    // Create terminal instance
    const terminal = new XTerminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: "'Fira Code', 'Cascadia Code', Consolas, monospace",
      theme: {
        background: '#1e1e1e',
        foreground: '#d4d4d4',
        cursor: '#d4d4d4',
        cursorAccent: '#1e1e1e',
        selectionBackground: '#264f78',
        black: '#000000',
        red: '#cd3131',
        green: '#0dbc79',
        yellow: '#e5e510',
        blue: '#2472c8',
        magenta: '#bc3fbc',
        cyan: '#11a8cd',
        white: '#e5e5e5',
        brightBlack: '#666666',
        brightRed: '#f14c4c',
        brightGreen: '#23d18b',
        brightYellow: '#f5f543',
        brightBlue: '#3b8eea',
        brightMagenta: '#d670d6',
        brightCyan: '#29b8db',
        brightWhite: '#ffffff',
      },
      allowProposedApi: true,
    });

    // Add fit addon
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);

    // Open terminal in DOM
    terminal.open(terminalRef.current);
    fitAddon.fit();

    // Store refs
    xtermRef.current = terminal;
    fitAddonRef.current = fitAddon;

    // Write welcome message
    terminal.writeln('\x1b[1;36m╔════════════════════════════════════════╗\x1b[0m');
    terminal.writeln('\x1b[1;36m║       Welcome to CodeX Terminal        ║\x1b[0m');
    terminal.writeln('\x1b[1;36m╚════════════════════════════════════════╝\x1b[0m');
    terminal.writeln('');
    terminal.write('\x1b[1;32m$ \x1b[0m');

    // Handle window resize
    const handleResize = () => {
      fitAddon.fit();
    };
    window.addEventListener('resize', handleResize);

    // Cleanup
    return () => {
      window.removeEventListener('resize', handleResize);
      terminal.dispose();
    };
  }, []);

  // Handle keyboard input
  useEffect(() => {
    const terminal = xtermRef.current;
    if (!terminal) return;

    const handleData = (data: string) => {
      const code = data.charCodeAt(0);

      // Enter key
      if (code === 13) {
        terminal.write('\r\n');
        
        if (commandBufferRef.current.trim()) {
          // Send command to server
          socket?.emit('execute-command', { 
            command: commandBufferRef.current,
            projectId 
          });
        } else {
          terminal.write('\x1b[1;32m$ \x1b[0m');
        }
        
        commandBufferRef.current = '';
        return;
      }

      // Backspace
      if (code === 127) {
        if (commandBufferRef.current.length > 0) {
          commandBufferRef.current = commandBufferRef.current.slice(0, -1);
          terminal.write('\b \b');
        }
        return;
      }

      // Ctrl+C
      if (code === 3) {
        terminal.write('^C\r\n');
        terminal.write('\x1b[1;32m$ \x1b[0m');
        commandBufferRef.current = '';
        socket?.emit('terminal-interrupt', { projectId });
        return;
      }

      // Ctrl+L (clear)
      if (code === 12) {
        terminal.clear();
        terminal.write('\x1b[1;32m$ \x1b[0m');
        terminal.write(commandBufferRef.current);
        return;
      }

      // Regular character
      if (code >= 32) {
        commandBufferRef.current += data;
        terminal.write(data);
      }
    };

    const disposable = terminal.onData(handleData);

    return () => {
      disposable.dispose();
    };
  }, [socket, projectId]);

  // Listen for terminal output from server
  useEffect(() => {
    if (!socket) return;

    const handleTerminalOutput = (data: { type: 'stdout' | 'stderr'; data: string }) => {
      const terminal = xtermRef.current;
      if (!terminal) return;

      if (data.type === 'stderr') {
        terminal.write(`\x1b[1;31m${data.data}\x1b[0m`);
      } else {
        terminal.write(data.data);
      }
    };

    const handleCommandResult = (data: { stdout: string; stderr: string; exitCode: number }) => {
      const terminal = xtermRef.current;
      if (!terminal) return;

      if (data.stdout) {
        terminal.write(data.stdout);
        if (!data.stdout.endsWith('\n')) {
          terminal.write('\r\n');
        }
      }

      if (data.stderr) {
        terminal.write(`\x1b[1;31m${data.stderr}\x1b[0m`);
        if (!data.stderr.endsWith('\n')) {
          terminal.write('\r\n');
        }
      }

      // Show exit code if non-zero
      if (data.exitCode !== 0) {
        terminal.write(`\x1b[1;31mProcess exited with code ${data.exitCode}\x1b[0m\r\n`);
      }

      terminal.write('\x1b[1;32m$ \x1b[0m');
    };

    socket.on('terminal-output', handleTerminalOutput);
    socket.on('command-result', handleCommandResult);

    return () => {
      socket.off('terminal-output', handleTerminalOutput);
      socket.off('command-result', handleCommandResult);
    };
  }, [socket]);

  // Focus terminal on click
  const handleClick = useCallback(() => {
    xtermRef.current?.focus();
  }, []);

  return (
    <div className="terminal-container" onClick={handleClick}>
      <div className="terminal-header">
        <span>Terminal</span>
        <div className="terminal-actions">
          <button
            title="Clear"
            onClick={() => {
              xtermRef.current?.clear();
              xtermRef.current?.write('\x1b[1;32m$ \x1b[0m');
            }}
          >
            🗑️
          </button>
        </div>
      </div>
      <div 
        ref={terminalRef} 
        className="terminal-content"
        style={{ height: 'calc(100% - 32px)' }}
      />
    </div>
  );
};
```

---

## State Management

### File Store

```typescript
// src/store/fileStore.ts
import { create } from 'zustand';
import type { FileTreeNode, OpenFile, FileLock } from '../types/file';
import { filesApi } from '../api/files';

interface FileState {
  // File tree
  fileTree: FileTreeNode | null;
  setFileTree: (tree: FileTreeNode) => void;

  // Open files
  openFiles: Map<string, OpenFile>;
  activeFile: string | null;
  
  // Locks
  lockedFiles: Map<string, FileLock>;

  // Actions
  openFile: (projectId: string, filepath: string) => Promise<void>;
  closeFile: (filepath: string) => void;
  setActiveFile: (filepath: string | null) => void;
  updateFileContent: (filepath: string, content: string) => void;
  markFileDirty: (filepath: string) => void;
  saveFile: (projectId: string, filepath: string, content: string) => Promise<void>;
  saveAllFiles: (projectId: string) => Promise<void>;
  setFileLock: (filepath: string, lock: FileLock | null) => void;
}

export const useFileStore = create<FileState>((set, get) => ({
  fileTree: null,
  openFiles: new Map(),
  activeFile: null,
  lockedFiles: new Map(),

  setFileTree: (tree: FileTreeNode) => {
    set({ fileTree: tree });
  },

  openFile: async (projectId: string, filepath: string) => {
    const { openFiles } = get();
    
    // Check if already open
    if (openFiles.has(filepath)) {
      set({ activeFile: filepath });
      return;
    }

    try {
      const data = await filesApi.readFile(projectId, filepath);
      
      const language = getLanguageFromPath(filepath);
      
      const file: OpenFile = {
        path: filepath,
        content: data.content,
        originalContent: data.content,
        isDirty: false,
        isLocked: false,
        lockedByMe: false,
        language,
      };

      set((state) => ({
        openFiles: new Map(state.openFiles).set(filepath, file),
        activeFile: filepath,
      }));
    } catch (error) {
      console.error('Failed to open file:', error);
      throw error;
    }
  },

  closeFile: (filepath: string) => {
    set((state) => {
      const newOpenFiles = new Map(state.openFiles);
      newOpenFiles.delete(filepath);

      // If closing active file, switch to another
      let newActiveFile = state.activeFile;
      if (state.activeFile === filepath) {
        const files = Array.from(newOpenFiles.keys());
        newActiveFile = files.length > 0 ? files[files.length - 1] : null;
      }

      return {
        openFiles: newOpenFiles,
        activeFile: newActiveFile,
      };
    });
  },

  setActiveFile: (filepath: string | null) => {
    set({ activeFile: filepath });
  },

  updateFileContent: (filepath: string, content: string) => {
    set((state) => {
      const file = state.openFiles.get(filepath);
      if (!file) return state;

      const newOpenFiles = new Map(state.openFiles);
      newOpenFiles.set(filepath, {
        ...file,
        content,
        isDirty: content !== file.originalContent,
      });

      return { openFiles: newOpenFiles };
    });
  },

  markFileDirty: (filepath: string) => {
    set((state) => {
      const file = state.openFiles.get(filepath);
      if (!file || file.isDirty) return state;

      const newOpenFiles = new Map(state.openFiles);
      newOpenFiles.set(filepath, { ...file, isDirty: true });

      return { openFiles: newOpenFiles };
    });
  },

  saveFile: async (projectId: string, filepath: string, content: string) => {
    try {
      await filesApi.writeFile(projectId, filepath, content);

      set((state) => {
        const file = state.openFiles.get(filepath);
        if (!file) return state;

        const newOpenFiles = new Map(state.openFiles);
        newOpenFiles.set(filepath, {
          ...file,
          content,
          originalContent: content,
          isDirty: false,
        });

        return { openFiles: newOpenFiles };
      });
    } catch (error) {
      console.error('Failed to save file:', error);
      throw error;
    }
  },

  saveAllFiles: async (projectId: string) => {
    const { openFiles, saveFile } = get();
    
    const dirtyFiles = Array.from(openFiles.entries())
      .filter(([_, file]) => file.isDirty);

    await Promise.all(
      dirtyFiles.map(([filepath, file]) => saveFile(projectId, filepath, file.content))
    );
  },

  setFileLock: (filepath: string, lock: FileLock | null) => {
    set((state) => {
      const newLockedFiles = new Map(state.lockedFiles);
      
      if (lock) {
        newLockedFiles.set(filepath, lock);
      } else {
        newLockedFiles.delete(filepath);
      }

      return { lockedFiles: newLockedFiles };
    });
  },
}));

// Helper function
function getLanguageFromPath(filepath: string): string {
  const ext = filepath.split('.').pop()?.toLowerCase();
  const languageMap: Record<string, string> = {
    js: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    py: 'python',
    json: 'json',
    md: 'markdown',
    html: 'html',
    css: 'css',
  };
  return languageMap[ext || ''] || 'plaintext';
}
```

---

## Complete Working Example

### Project Workspace Component

```typescript
// src/components/ProjectWorkspace.tsx
import React, { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { useSocketStore } from '../store/socketStore';
import { useFileStore } from '../store/fileStore';
import { projectsApi } from '../api/projects';
import { FileTree } from './fileTree/FileTree';
import { CodeEditor } from './editor/CodeEditor';
import { EditorTabs } from './editor/EditorTabs';
import { Terminal } from './terminal/Terminal';
import { ContainerStatus } from './projects/ContainerStatus';
import { ActiveUsers } from './collaboration/ActiveUsers';
import type { Project } from '../types/project';

export const ProjectWorkspace: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { token, isAuthenticated } = useAuthStore();
  const { socket, connect, disconnect, joinProject, leaveProject, isConnected, activeUsers } = useSocketStore();
  const { openFiles, activeFile, openFile, closeFile, setActiveFile, updateFileContent, saveFile } = useFileStore();

  const [project, setProject] = useState<Project | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showTerminal, setShowTerminal] = useState(true);

  // Load project data
  useEffect(() => {
    if (!projectId) return;

    const loadProject = async () => {
      try {
        setIsLoading(true);
        const { project: projectData } = await projectsApi.getProject(projectId);
        setProject(projectData);
        setError(null);
      } catch (err: any) {
        setError(err.response?.data?.error || 'Failed to load project');
        if (err.response?.status === 404) {
          navigate('/dashboard');
        }
      } finally {
        setIsLoading(false);
      }
    };

    loadProject();
  }, [projectId, navigate]);

  // Connect to WebSocket and join project
  useEffect(() => {
    if (!token || !project) return;

    // Connect if not already connected
    if (!isConnected) {
      connect(token);
    }

    // Join project room once connected
    const handleConnect = () => {
      joinProject(project.teamId, project.projectId);
    };

    if (socket) {
      if (socket.connected) {
        handleConnect();
      } else {
        socket.on('connect', handleConnect);
      }
    }

    // Cleanup
    return () => {
      socket?.off('connect', handleConnect);
      leaveProject();
    };
  }, [token, project, socket, isConnected, connect, joinProject, leaveProject]);

  // Handle file selection from tree
  const handleFileSelect = useCallback(async (filepath: string) => {
    if (!projectId) return;
    
    try {
      await openFile(projectId, filepath);
    } catch (err) {
      console.error('Failed to open file:', err);
    }
  }, [projectId, openFile]);

  // Handle editor content changes
  const handleContentChange = useCallback((filepath: string, content: string) => {
    updateFileContent(filepath, content);
  }, [updateFileContent]);

  // Handle save (Ctrl+S is handled in editor, this is for explicit saves)
  const handleSave = useCallback(async (filepath: string) => {
    if (!projectId) return;
    
    const file = openFiles.get(filepath);
    if (!file) return;

    try {
      await saveFile(projectId, filepath, file.content);
    } catch (err) {
      console.error('Failed to save file:', err);
    }
  }, [projectId, openFiles, saveFile]);

  // Get current file content
  const currentFile = activeFile ? openFiles.get(activeFile) : null;

  // Loading state
  if (isLoading) {
    return (
      <div className="workspace-loading">
        <div className="spinner-large"></div>
        <p>Loading project...</p>
      </div>
    );
  }

  // Error state
  if (error || !project) {
    return (
      <div className="workspace-error">
        <h2>Error</h2>
        <p>{error || 'Project not found'}</p>
        <button onClick={() => navigate('/dashboard')}>Back to Dashboard</button>
      </div>
    );
  }

  return (
    <div className="project-workspace">
      {/* Header */}
      <header className="workspace-header">
        <div className="header-left">
          <button className="back-button" onClick={() => navigate('/dashboard')}>
            ← Back
          </button>
          <h1>{project.name}</h1>
          <span className="project-type">{project.type}</span>
        </div>
        <div className="header-center">
          <ContainerStatus container={project.container} projectId={project.projectId} />
        </div>
        <div className="header-right">
          <ActiveUsers users={activeUsers} />
          <span className={`connection-status ${isConnected ? 'connected' : 'disconnected'}`}>
            {isConnected ? '🟢 Connected' : '🔴 Disconnected'}
          </span>
        </div>
      </header>

      {/* Main workspace */}
      <div className="workspace-main">
        {/* Sidebar - File Tree */}
        <aside className="workspace-sidebar">
          <FileTree 
            projectId={project.projectId} 
            onFileSelect={handleFileSelect} 
          />
        </aside>

        {/* Editor area */}
        <main className="workspace-editor">
          {/* Editor tabs */}
          <EditorTabs
            openFiles={openFiles}
            activeFile={activeFile}
            onTabSelect={setActiveFile}
            onTabClose={closeFile}
            onSave={handleSave}
          />

          {/* Editor content */}
          <div className="editor-content">
            {currentFile ? (
              <CodeEditor
                projectId={project.projectId}
                filepath={activeFile!}
                content={currentFile.content}
                language={currentFile.language}
                isReadOnly={currentFile.isLocked && !currentFile.lockedByMe}
                onContentChange={(content) => handleContentChange(activeFile!, content)}
              />
            ) : (
              <div className="editor-placeholder">
                <p>Select a file from the explorer to start editing</p>
                <p className="hint">Or create a new file with the + button</p>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Terminal panel */}
      {showTerminal && (
        <div className="workspace-terminal">
          <Terminal projectId={project.projectId} />
        </div>
      )}

      {/* Terminal toggle */}
      <button 
        className="terminal-toggle"
        onClick={() => setShowTerminal(!showTerminal)}
      >
        {showTerminal ? '▼ Hide Terminal' : '▲ Show Terminal'}
      </button>
    </div>
  );
};
```

### Editor Tabs Component

```typescript
// src/components/editor/EditorTabs.tsx
import React from 'react';
import type { OpenFile } from '../../types/file';

interface EditorTabsProps {
  openFiles: Map<string, OpenFile>;
  activeFile: string | null;
  onTabSelect: (filepath: string) => void;
  onTabClose: (filepath: string) => void;
  onSave: (filepath: string) => void;
}

export const EditorTabs: React.FC<EditorTabsProps> = ({
  openFiles,
  activeFile,
  onTabSelect,
  onTabClose,
  onSave,
}) => {
  const handleClose = (e: React.MouseEvent, filepath: string) => {
    e.stopPropagation();
    
    const file = openFiles.get(filepath);
    if (file?.isDirty) {
      if (confirm('This file has unsaved changes. Save before closing?')) {
        onSave(filepath);
      }
    }
    
    onTabClose(filepath);
  };

  const handleMiddleClick = (e: React.MouseEvent, filepath: string) => {
    if (e.button === 1) { // Middle mouse button
      e.preventDefault();
      handleClose(e, filepath);
    }
  };

  if (openFiles.size === 0) {
    return null;
  }

  return (
    <div className="editor-tabs">
      {Array.from(openFiles.entries()).map(([filepath, file]) => {
        const filename = filepath.split('/').pop() || filepath;
        const isActive = filepath === activeFile;

        return (
          <div
            key={filepath}
            className={`editor-tab ${isActive ? 'active' : ''} ${file.isDirty ? 'dirty' : ''}`}
            onClick={() => onTabSelect(filepath)}
            onMouseDown={(e) => handleMiddleClick(e, filepath)}
            title={filepath}
          >
            <span className="tab-icon">
              {file.isLocked && !file.lockedByMe ? '🔒' : getFileIcon(filename)}
            </span>
            <span className="tab-name">
              {filename}
              {file.isDirty && <span className="dirty-indicator">●</span>}
            </span>
            <button
              className="tab-close"
              onClick={(e) => handleClose(e, filepath)}
              title="Close"
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
};

function getFileIcon(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase();
  const iconMap: Record<string, string> = {
    js: '🟨',
    jsx: '⚛️',
    ts: '🔷',
    tsx: '⚛️',
    py: '🐍',
    json: '📋',
    md: '📝',
    html: '🌐',
    css: '🎨',
  };
  return iconMap[ext || ''] || '📄';
}
```

---

## Error Handling & Edge Cases

### Global Error Boundary

```typescript
// src/components/ErrorBoundary.tsx
import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return this.props.fallback || (
        <div className="error-boundary">
          <h2>Something went wrong</h2>
          <p>{this.state.error?.message}</p>
          <button onClick={() => window.location.reload()}>
            Reload Page
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
```

### Connection Recovery Hook

```typescript
// src/hooks/useConnectionRecovery.ts
import { useEffect, useRef } from 'react';
import { useSocketStore } from '../store/socketStore';
import { useAuthStore } from '../store/authStore';

export const useConnectionRecovery = () => {
  const { socket, isConnected, connect } = useSocketStore();
  const { token } = useAuthStore();
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (!socket || !token) return;

    const handleDisconnect = (reason: string) => {
      console.log('Disconnected:', reason);

      // Auto-reconnect for certain disconnect reasons
      if (reason === 'io server disconnect' || reason === 'transport close') {
        reconnectTimeoutRef.current = setTimeout(() => {
          console.log('Attempting to reconnect...');
          connect(token);
        }, 2000);
      }
    };

    socket.on('disconnect', handleDisconnect);

    return () => {
      socket.off('disconnect', handleDisconnect);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, [socket, token, connect]);

  return { isConnected };
};
```

---

## Performance Optimization

### Virtualized File Tree

For large projects with thousands of files, consider using a virtualized list:

```typescript
// src/components/fileTree/VirtualizedFileTree.tsx
import React, { useMemo } from 'react';
import { FixedSizeList as List } from 'react-window';
import type { FileTreeNode } from '../../types/file';

interface VirtualizedFileTreeProps {
  tree: FileTreeNode;
  onFileSelect: (path: string) => void;
}

export const VirtualizedFileTree: React.FC<VirtualizedFileTreeProps> = ({
  tree,
  onFileSelect,
}) => {
  // Flatten tree for virtualization
  const flattenedItems = useMemo(() => {
    const items: { node: FileTreeNode; depth: number }[] = [];
    
    const flatten = (node: FileTreeNode, depth: number) => {
      items.push({ node, depth });
      if (node.type === 'directory' && node.children) {
        node.children.forEach((child) => flatten(child, depth + 1));
      }
    };
    
    flatten(tree, 0);
    return items;
  }, [tree]);

  const Row = ({ index, style }: { index: number; style: React.CSSProperties }) => {
    const { node, depth } = flattenedItems[index];
    
    return (
      <div 
        style={{ ...style, paddingLeft: depth * 16 }}
        onClick={() => node.type === 'file' && onFileSelect(node.path)}
      >
        {node.name}
      </div>
    );
  };

  return (
    <List
      height={600}
      itemCount={flattenedItems.length}
      itemSize={24}
      width="100%"
    >
      {Row}
    </List>
  );
};
```

### Debounced File Saves

```typescript
// src/hooks/useDebouncedSave.ts
import { useRef, useCallback } from 'react';

export const useDebouncedSave = (
  saveFunction: (content: string) => Promise<void>,
  delay: number = 2000
) => {
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pendingContentRef = useRef<string | null>(null);

  const debouncedSave = useCallback((content: string) => {
    pendingContentRef.current = content;

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = setTimeout(async () => {
      if (pendingContentRef.current !== null) {
        try {
          await saveFunction(pendingContentRef.current);
          pendingContentRef.current = null;
        } catch (error) {
          console.error('Auto-save failed:', error);
        }
      }
    }, delay);
  }, [saveFunction, delay]);

  const flushSave = useCallback(async () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    if (pendingContentRef.current !== null) {
      await saveFunction(pendingContentRef.current);
      pendingContentRef.current = null;
    }
  }, [saveFunction]);

  return { debouncedSave, flushSave };
};
```

---

## Deployment Considerations

### Environment-Specific Configuration

```typescript
// src/config/index.ts
interface Config {
  apiBaseUrl: string;
  wsUrl: string;
  enableCollaborativeCursors: boolean;
  autoSaveInterval: number;
  maxFileSizeBytes: number;
}

export const config: Config = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000',
  wsUrl: import.meta.env.VITE_WS_URL || 'http://localhost:3000',
  enableCollaborativeCursors: import.meta.env.VITE_ENABLE_COLLABORATIVE_CURSORS === 'true',
  autoSaveInterval: parseInt(import.meta.env.VITE_AUTO_SAVE_INTERVAL || '5000'),
  maxFileSizeBytes: 10 * 1024 * 1024, // 10MB
};
```

### Production Build Configuration

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    minify: 'terser',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          editor: ['@monaco-editor/react'],
          terminal: ['@xterm/xterm', '@xterm/addon-fit'],
          socket: ['socket.io-client'],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['@monaco-editor/react', '@xterm/xterm'],
  },
});
```

---

## Summary

This guide covered the complete frontend implementation for CodeX:

1. **Authentication** - JWT-based auth with Axios interceptors and Zustand store
2. **Team & Project Management** - Full CRUD operations with proper error handling
3. **File System** - Monaco Editor integration, file tree with context menus
4. **Real-Time Collaboration** - Socket.io for live updates, file locking, cursor sharing
5. **Terminal** - Xterm.js connected to Docker containers
6. **State Management** - Zustand stores for auth, files, and sockets
7. **Performance** - Virtualization, debouncing, and code splitting

The code examples are complete and runnable. Copy them into your project, install dependencies, and you'll have a working collaborative IDE frontend!

For questions or issues, refer to the API documentation or the backend architecture guide.
