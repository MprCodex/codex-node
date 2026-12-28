/**
 * MongoDB document shapes — the single source of truth for what lives in
 * each collection. Add fields here (optional unless every writer sets them)
 * rather than widening with `any` at the call site.
 */

export type TeamRole = 'owner' | 'admin' | 'member';
export type ContainerStatus =
  | 'running'
  | 'paused'
  | 'stopped'
  | 'creating'
  | 'error'
  | 'not-assigned'
  | (string & {});

export interface UserDoc {
  userId: string;
  email: string;
  username: string;
  passwordHash: string;
  /** Promote by setting `role: 'admin'` directly in the DB — no API by design. */
  role?: 'user' | 'admin';
  createdAt: Date;
  lastLogin: Date;
}

export interface TeamMember {
  userId: string;
  role: TeamRole;
  joinedAt: Date;
  username?: string;
  email?: string;
}

export interface TeamDoc {
  teamId: string;
  name: string;
  members: TeamMember[];
  projects: string[];
  createdBy?: string;
  createdAt: Date;
  lastActive: Date;
}

export interface ProjectContainer {
  containerId?: string | null;
  containerName?: string | null;
  imageName?: string | null;
  status?: ContainerStatus;
  assignedAt?: Date | null;
  lastUsed?: Date | null;
  hostPort?: number | null;
  internalPort?: number | null;
  error?: string | null;
}

export interface ProjectMetadata {
  entryCommand?: string | null;
  installedPackages?: string[];
  envVars?: Record<string, string>;
  dependencies?: Record<string, string>;
  /** Optional hints read by the AI Error Detective (ai-modules/error-detective). */
  language?: string;
  entryPoint?: string | null;
  packageManager?: string | null;
}

export interface ProjectDoc {
  projectId: string;
  name: string;
  type: string;
  /** Legacy name of `type` on old documents; read as a fallback by containerService.startContainer. */
  framework?: string;
  teamId: string;
  createdBy: string;
  createdAt: Date;
  lastAccessed: Date;
  notes?: string;
  /** Top-level status written by PATCH /api/projects/:projectId (distinct from container.status). */
  status?: 'running' | 'paused' | 'stopped' | 'creating' | 'error';
  container?: ProjectContainer | null;
  metadata?: ProjectMetadata;
  filesystem?: ProjectFilesystem;
}

/** On-disk location + stats, maintained by fileService.updateFilesystemStats. */
export interface ProjectFilesystem {
  projectPath?: string;
  totalSize?: number;
  fileCount?: number;
  lastSyncedAt?: Date;
}

export interface ContainerMappingDoc {
  containerId: string;
  containerName: string;
  type: string;
  projectId: string | null;
  teamId: string | null;
  status: string;
  hostPort?: number | null;
  internalPorts?: number[];
  createdAt: Date;
  assignedAt?: Date | null;
  lastActivity: Date;
  usageStats?: {
    totalUptime?: number;
    projectsServed?: number;
    lastRecycled?: Date | null;
  };
}

export interface FileLockDoc {
  projectId: string;
  teamId?: string;
  filename: string;
  lockedBy: string;
  username?: string;
  socketId: string;
  timestamp: Date;
}

export interface SessionDoc {
  socketId: string;
  userId: string;
  username?: string;
  teamId: string;
  projectId: string;
  activeFiles: string[];
  connectedAt: Date;
  lastActivity: Date;
}

export interface ProjectFileDoc {
  fileId: string;
  projectId: string;
  path: string;
  name?: string;
  type: 'file' | 'directory';
  size?: number;
  lockedBy?: string | null;
  createdBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
  extension?: string;
  /** Cached file content; null for directories and large files. */
  content?: string | null;
  isLarge?: boolean;
  mimeType?: string;
  lockedAt?: Date | null;
  version?: number;
  lastModifiedBy?: string;
}

export interface ContainerEventDoc {
  eventId: string;
  containerId: string;
  projectId?: string | null;
  eventType: string;
  timestamp: Date;
  details?: Record<string, unknown>;
}

/** One persistent team-chat message (per project). */
export interface ChatMessageDoc {
  messageId: string;
  projectId: string;
  teamId: string;
  userId: string;
  username: string;
  text: string;
  createdAt: Date;
}

/** The authenticated principal attached to HTTP requests. */
export interface AuthUser {
  userId: string;
  email: string;
  username: string;
  role: 'user' | 'admin';
}
