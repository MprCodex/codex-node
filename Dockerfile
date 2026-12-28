# CodeX Backend API (TypeScript + Fastify)
# Multi-stage build for production deployment

# ===========================================
# Stage 1: Production dependencies only
# ===========================================
FROM node:22-alpine AS dependencies

WORKDIR /app

COPY package*.json ./

RUN npm ci --omit=dev && npm cache clean --force

# ===========================================
# Stage 2: Compile TypeScript -> dist/
# ===========================================
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./

# All dependencies (dev included — typescript is a devDependency)
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/

RUN npm run build

# ===========================================
# Stage 3: Production image
# ===========================================
FROM node:22-alpine

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="CodeX Backend API Server"

# Set environment variables
ENV NODE_ENV=production \
    PORT=5000

WORKDIR /app

# Install runtime dependencies
# docker-cli is required because the app shells out to `docker` (spawn/spawnSync)
# to manage per-project code-execution containers via the mounted host socket.
RUN apk add --no-cache \
    curl \
    tini \
    docker-cli

# Production node_modules from the dependencies stage
COPY --from=dependencies /app/node_modules ./node_modules

# Compiled application
COPY --from=builder /app/dist ./dist
COPY package*.json ./

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 && \
    chown -R nodejs:nodejs /app

USER nodejs

# Expose API port
EXPOSE 5000

# Health check — the app exposes a public /health endpoint on $PORT
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:${PORT}/health || exit 1

# Use tini as init system
ENTRYPOINT ["/sbin/tini", "--"]

# Start the application
CMD ["node", "dist/server.js"]
