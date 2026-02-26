# CodeX Angular Development Container
# Optimized for Angular development

FROM node:22-alpine

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured Angular development environment"

# Set environment variables
ENV NODE_ENV=development \
    NPM_CONFIG_LOGLEVEL=warn \
    NG_CLI_ANALYTICS=false

WORKDIR /workspace

# Install development tools and dependencies
RUN apk add --no-cache \
    git \
    vim \
    nano \
    curl \
    wget \
    bash

# Install global npm packages for Angular development
RUN npm install -g \
    @angular/cli \
    typescript \
    eslint \
    prettier \
    serve

# Create non-root user for security
RUN adduser -D -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
