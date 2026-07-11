# CodeX Backend API
# Multi-stage build for production deployment

# ===========================================
# Stage 1: Install dependencies
# ===========================================
FROM node:18-alpine AS dependencies

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install production dependencies
RUN npm ci --only=production && npm cache clean --force

# ===========================================
# Stage 2: Build application
# ===========================================
FROM node:18-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install all dependencies (including dev for building)
RUN npm ci

# Copy source code
COPY src/ ./src/

# If you have a build step, run it here
# RUN npm run build

# ===========================================
# Stage 3: Production image
# ===========================================
FROM node:18-alpine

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

# Copy node_modules from dependencies stage
COPY --from=dependencies /app/node_modules ./node_modules

# Copy application code
COPY --from=builder /app/src ./src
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
CMD ["node", "src/server.js"]
