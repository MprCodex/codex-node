# CodeX Go Development Container
# Optimized for Go development

FROM golang:1.22-bookworm

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured Go development environment"

# Set environment variables
ENV GO111MODULE=on \
    CGO_ENABLED=0 \
    GOOS=linux \
    GOPATH=/go \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    GOTOOLCHAIN=local

WORKDIR /workspace

# Install development tools and dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    vim \
    nano \
    curl \
    wget \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Install common Go tools
RUN go install golang.org/x/tools/gopls@v0.16.2 \
    && go install github.com/go-delve/delve/cmd/dlv@v1.22.1 \
    && go install github.com/golangci/golangci-lint/cmd/golangci-lint@v1.57.2 \
    && go install github.com/air-verse/air@v1.52.3

# Create non-root user for security
RUN useradd -m -s /bin/bash developer \
    && chown -R developer:developer /workspace /go

# Default command
CMD ["/bin/bash"]
