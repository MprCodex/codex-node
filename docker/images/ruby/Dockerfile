# CodeX Ruby Development Container
# Optimized for Ruby and Rails development

FROM ruby:3.3-bookworm

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured Ruby development environment"

# Set environment variables
ENV LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    BUNDLE_JOBS=4 \
    BUNDLE_RETRY=3

WORKDIR /workspace

# Install development tools and dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    vim \
    nano \
    curl \
    wget \
    build-essential \
    libsqlite3-dev \
    libpq-dev \
    nodejs \
    npm \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Install common Ruby gems
RUN gem install \
    bundler \
    rails \
    rubocop \
    pry \
    solargraph

# Create non-root user for security
RUN useradd -m -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
