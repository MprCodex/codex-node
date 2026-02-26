# CodeX HTML/CSS Development Container
# Optimized for static web development with live server

FROM node:22-alpine

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured HTML/CSS development environment"

# Set environment variables
ENV NODE_ENV=development

WORKDIR /workspace

# Install development tools and dependencies
RUN apk add --no-cache \
    git \
    vim \
    nano \
    curl \
    wget \
    bash

# Install global npm packages for web development
RUN npm install -g \
    live-server \
    serve \
    browser-sync \
    sass \
    postcss \
    autoprefixer \
    prettier \
    html-minifier

# Create non-root user for security
RUN adduser -D -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
