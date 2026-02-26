# CodeX C++ Development Container
# Optimized for C++ development with modern C++ standards

FROM gcc:13-bookworm

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured C++ development environment"

# Set environment variables
ENV LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

WORKDIR /workspace

# Install development tools and dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    vim \
    nano \
    curl \
    wget \
    gdb \
    valgrind \
    cmake \
    make \
    build-essential \
    clang \
    clang-format \
    lldb \
    libboost-all-dev \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Create non-root user for security
RUN useradd -m -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
