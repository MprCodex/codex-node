# CodeX Node.js Development Container
# Optimized for Express and general Node.js backend development
# Multi-stage build for smaller final image

# ===========================================
# Stage 1: Install global packages
# ===========================================
FROM node:22-alpine AS builder

# Install build dependencies
RUN apk add --no-cache python3 make g++

WORKDIR /build

# Install global npm packages
RUN npm install -g \
    express-generator \
    nodemon \
    pm2 \
    typescript \
    ts-node \
    npm-check-updates \
    eslint \
    prettier

# Pre-install common Node.js dependencies
COPY package.json /build/package.json
RUN npm install --omit=dev

# ===========================================
# Stage 2: Final image
# ===========================================
FROM node:22-alpine

LABEL maintainer="CodeX Team"
LABEL version="2.0"
LABEL description="Pre-configured Node.js development environment (optimized)"

# Set environment variables
ENV NODE_ENV=development \
    NPM_CONFIG_LOGLEVEL=warn

WORKDIR /workspace

# Install minimal runtime dependencies
RUN apk add --no-cache \
    git \
    vim \
    nano \
    curl \
    bash \
    util-linux

# Copy global packages from builder
COPY --from=builder /usr/local/lib/node_modules /usr/local/lib/node_modules
COPY --from=builder /usr/local/bin /usr/local/bin

# Copy pre-installed dependencies
COPY --from=builder /build/node_modules /opt/npm-cache/node_modules

# Create non-root user for security
RUN adduser -D -s /bin/bash codex && \
    chown -R codex:codex /workspace

# Expose common Node.js ports
EXPOSE 3000 5000 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/health || curl -f http://localhost:5000/health || exit 0

# Default command - keep container running
CMD ["sh"]
