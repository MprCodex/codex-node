# CodeX Frontend–Backend Integration Guide

> **Purpose:** Step-by-step prompt for GitHub Copilot to implement complete frontend–backend
> integration. The work is split into **two fully independent tracks** that can be executed by
> two developers in parallel with **zero interdependency**.
>
> Each track is a self-contained file — hand one to each developer.

---

## Tracks

| Track | File | Scope | Developer |
|-------|------|-------|-----------|
| **A** | [TRACK-A.md](TRACK-A.md) | Auth, Teams, Projects, Dashboard | Developer 1 |
| **B** | [TRACK-B.md](TRACK-B.md) | Real-Time Editor, Terminal, Collaboration | Developer 2 |

Both tracks share a **Shared Foundation** (SF-1 → SF-6) that must be completed first by either developer. The foundation tasks are duplicated in both files so each is fully self-contained.

## Quick Start

1. Complete the **Shared Foundation** (in either track file — they're identical)
2. Hand [TRACK-A.md](TRACK-A.md) to Developer 1
3. Hand [TRACK-B.md](TRACK-B.md) to Developer 2
4. Each developer works independently — zero file overlap
5. Merge both branches → run the **Final Merge Checklist** (at the bottom of each track file)

## Environment Variables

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
CORS_ALLOWED_ORIGINS=http://localhost:3000
ENABLE_CONTAINER_POOL=false
PROJECTS_DIR=./projects
NODE_ENV=development
```
