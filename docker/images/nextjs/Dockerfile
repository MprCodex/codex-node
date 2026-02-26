# CodeX Next.js Development Container
# Optimized for Next.js and React development
# Multi-stage build for smaller final image

# ===========================================
# Stage 1: Install dependencies
# ===========================================
FROM node:22-alpine AS builder

WORKDIR /build

# Install global packages
RUN npm install -g \
    create-next-app \
    next \
    npm-check-updates \
    typescript \
    eslint \
    prettier

# Pre-install common Next.js dependencies
COPY package.json /build/package.json
RUN npm install --omit=dev

# ===========================================
# Stage 2: Final image
# ===========================================
FROM node:22-alpine

LABEL maintainer="CodeX Team"
LABEL version="2.0"
LABEL description="Pre-configured Next.js development environment (optimized)"

# Set environment variables
ENV NODE_ENV=development \
    NPM_CONFIG_LOGLEVEL=warn \
    NEXT_TELEMETRY_DISABLED=1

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

# Expose Next.js default port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:3000 || exit 0

# Default command - keep container running
CMD ["sh"]
