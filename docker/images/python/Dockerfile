# CodeX Python Development Container
# Optimized for Flask, FastAPI, and general Python development
# Multi-stage build for smaller final image

# ===========================================
# Stage 1: Build dependencies
# ===========================================
FROM python:3.11-slim AS builder

# Install build dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Create virtual environment
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Install Python packages in virtual environment
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt

# ===========================================
# Stage 2: Final image
# ===========================================
FROM python:3.11-slim

LABEL maintainer="CodeX Team"
LABEL version="2.0"
LABEL description="Pre-configured Python development environment (optimized)"

# Set environment variables
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PATH="/opt/venv/bin:$PATH"

WORKDIR /workspace

# Install minimal runtime dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    vim-tiny \
    nano \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean \
    && ln -s /usr/bin/vim.tiny /usr/bin/vim

# Copy virtual environment from builder
COPY --from=builder /opt/venv /opt/venv

# Create non-root user for security
RUN useradd -m -s /bin/bash codex && \
    chown -R codex:codex /workspace

# Expose common Python ports
EXPOSE 8000 5000 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:8000/health || curl -f http://localhost:5000/health || exit 0

# Default command - keep container running
CMD ["bash"]
