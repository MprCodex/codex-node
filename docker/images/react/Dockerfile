# CodeX React Development Container
# Optimized for React and Vite development

FROM node:22-alpine

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured React development environment"

# Set environment variables
ENV NODE_ENV=development \
    NPM_CONFIG_LOGLEVEL=warn

WORKDIR /workspace

# Install development tools and dependencies
RUN apk add --no-cache \
    git \
    vim \
    nano \
    curl \
    wget \
    bash

# Install global npm packages for React development
RUN npm install -g \
    create-react-app \
    create-vite \
    vite \
    typescript \
    eslint \
    prettier \
    serve

# Create non-root user for security
RUN adduser -D -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
