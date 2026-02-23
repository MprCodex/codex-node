#!/bin/bash

# ===========================================
# CodeX Container Pool Initialization Script
# ===========================================
# This script builds container images and initializes
# the container pool for production deployment.
# ===========================================

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
DOCKER_DIR="$PROJECT_ROOT/docker/images"

# Default pool sizes (can be overridden by env vars)
POOL_SIZE_PYTHON=${CONTAINER_POOL_SIZE_PYTHON:-3}
POOL_SIZE_NODEJS=${CONTAINER_POOL_SIZE_NODEJS:-3}
POOL_SIZE_NEXTJS=${CONTAINER_POOL_SIZE_NEXTJS:-3}

# Container naming prefix
CONTAINER_PREFIX="codex"

# ===========================================
# Helper Functions
# ===========================================

log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

check_docker() {
    if ! command -v docker &> /dev/null; then
        log_error "Docker is not installed. Please install Docker first."
        exit 1
    fi

    if ! docker info &> /dev/null; then
        log_error "Docker daemon is not running. Please start Docker."
        exit 1
    fi

    log_success "Docker is available and running"
}

check_images() {
    local missing_images=()
    
    for image in "codex-python:latest" "codex-nodejs:latest" "codex-nextjs:latest"; do
        if ! docker image inspect "$image" &> /dev/null; then
            missing_images+=("$image")
        fi
    done

    if [ ${#missing_images[@]} -gt 0 ]; then
        log_warning "Missing images: ${missing_images[*]}"
        return 1
    fi

    log_success "All required images are available"
    return 0
}

# ===========================================
# Build Functions
# ===========================================

build_images() {
    log_info "Building container images..."

    if [ ! -d "$DOCKER_DIR" ]; then
        log_error "Docker images directory not found: $DOCKER_DIR"
        exit 1
    fi

    # Build Python image
    log_info "Building Python image..."
    docker build -t codex-python:latest "$DOCKER_DIR/python" || {
        log_error "Failed to build Python image"
        exit 1
    }
    log_success "Python image built successfully"

    # Build Node.js image
    log_info "Building Node.js image..."
    docker build -t codex-nodejs:latest "$DOCKER_DIR/nodejs" || {
        log_error "Failed to build Node.js image"
        exit 1
    }
    log_success "Node.js image built successfully"

    # Build Next.js image
    log_info "Building Next.js image..."
    docker build -t codex-nextjs:latest "$DOCKER_DIR/nextjs" || {
        log_error "Failed to build Next.js image"
        exit 1
    }
    log_success "Next.js image built successfully"

    log_success "All images built successfully!"
}

# ===========================================
# Pool Initialization Functions
# ===========================================

create_container() {
    local type=$1
    local index=$2
    local image=""
    local name="${CONTAINER_PREFIX}-pool-${type}-${index}"

    case $type in
        python)
            image="codex-python:latest"
            ;;
        nodejs)
            image="codex-nodejs:latest"
            ;;
        nextjs)
            image="codex-nextjs:latest"
            ;;
        *)
            log_error "Unknown container type: $type"
            return 1
            ;;
    esac

    # Check if container already exists
    if docker ps -a --format '{{.Names}}' | grep -q "^${name}$"; then
        log_warning "Container $name already exists, skipping..."
        return 0
    fi

    log_info "Creating container: $name"

    docker create \
        --name "$name" \
        --memory="${CONTAINER_MEMORY_LIMIT:-1024m}" \
        --cpus="${CONTAINER_CPU_LIMIT:-0.5}" \
        --memory-swap="${CONTAINER_MEMORY_SWAP:-1g}" \
        --pids-limit="${CONTAINER_PIDS_LIMIT:-200}" \
        --network=codex-network \
        --label "codex.pool=true" \
        --label "codex.type=$type" \
        --label "codex.status=ready" \
        "$image" \
        tail -f /dev/null

    if [ $? -eq 0 ]; then
        log_success "Container $name created successfully"
        return 0
    else
        log_error "Failed to create container $name"
        return 1
    fi
}

initialize_pool() {
    log_info "Initializing container pool..."

    # Create network if it doesn't exist
    if ! docker network inspect codex-network &> /dev/null; then
        log_info "Creating Docker network: codex-network"
        docker network create codex-network
    fi

    local total_created=0
    local total_failed=0

    # Create Python containers
    log_info "Creating $POOL_SIZE_PYTHON Python containers..."
    for i in $(seq 1 $POOL_SIZE_PYTHON); do
        if create_container "python" "$i"; then
            ((total_created++))
        else
            ((total_failed++))
        fi
    done

    # Create Node.js containers
    log_info "Creating $POOL_SIZE_NODEJS Node.js containers..."
    for i in $(seq 1 $POOL_SIZE_NODEJS); do
        if create_container "nodejs" "$i"; then
            ((total_created++))
        else
            ((total_failed++))
        fi
    done

    # Create Next.js containers
    log_info "Creating $POOL_SIZE_NEXTJS Next.js containers..."
    for i in $(seq 1 $POOL_SIZE_NEXTJS); do
        if create_container "nextjs" "$i"; then
            ((total_created++))
        else
            ((total_failed++))
        fi
    done

    echo ""
    log_info "Pool initialization complete!"
    log_success "Total containers created: $total_created"
    
    if [ $total_failed -gt 0 ]; then
        log_warning "Failed to create: $total_failed containers"
    fi
}

# ===========================================
# Cleanup Functions
# ===========================================

cleanup_pool() {
    log_info "Cleaning up existing pool containers..."

    local containers=$(docker ps -a --filter "label=codex.pool=true" --format '{{.Names}}')
    
    if [ -z "$containers" ]; then
        log_info "No pool containers found"
        return 0
    fi

    for container in $containers; do
        log_info "Removing container: $container"
        docker rm -f "$container" 2>/dev/null || true
    done

    log_success "Pool cleanup complete"
}

# ===========================================
# Status Functions
# ===========================================

show_status() {
    echo ""
    echo "=========================================="
    echo "Container Pool Status"
    echo "=========================================="
    echo ""

    # Show images
    echo "Docker Images:"
    echo "-------------"
    docker images --filter "reference=codex-*" --format "table {{.Repository}}\t{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}"
    echo ""

    # Show pool containers
    echo "Pool Containers:"
    echo "----------------"
    docker ps -a --filter "label=codex.pool=true" --format "table {{.Names}}\t{{.Status}}\t{{.Image}}"
    echo ""

    # Show counts by type
    echo "Pool Summary:"
    echo "-------------"
    local python_count=$(docker ps -a --filter "label=codex.type=python" --filter "label=codex.pool=true" -q | wc -l)
    local nodejs_count=$(docker ps -a --filter "label=codex.type=nodejs" --filter "label=codex.pool=true" -q | wc -l)
    local nextjs_count=$(docker ps -a --filter "label=codex.type=nextjs" --filter "label=codex.pool=true" -q | wc -l)
    
    echo "  Python:  $python_count containers"
    echo "  Node.js: $nodejs_count containers"
    echo "  Next.js: $nextjs_count containers"
    echo ""
}

# ===========================================
# Main Script
# ===========================================

usage() {
    echo "Usage: $0 [command]"
    echo ""
    echo "Commands:"
    echo "  build       Build all container images"
    echo "  init        Initialize the container pool"
    echo "  cleanup     Remove all pool containers"
    echo "  status      Show pool status"
    echo "  all         Build images and initialize pool"
    echo "  help        Show this help message"
    echo ""
    echo "Environment Variables:"
    echo "  CONTAINER_POOL_SIZE_PYTHON    Number of Python containers (default: 3)"
    echo "  CONTAINER_POOL_SIZE_NODEJS    Number of Node.js containers (default: 3)"
    echo "  CONTAINER_POOL_SIZE_NEXTJS    Number of Next.js containers (default: 3)"
    echo "  CONTAINER_MEMORY_LIMIT        Memory limit per container (default: 512m)"
    echo "  CONTAINER_CPU_LIMIT           CPU limit per container (default: 0.5)"
    echo ""
}

main() {
    local command=${1:-help}

    echo ""
    echo "=========================================="
    echo "CodeX Container Pool Initialization"
    echo "=========================================="
    echo ""

    check_docker

    case $command in
        build)
            build_images
            ;;
        init)
            if ! check_images; then
                log_warning "Some images are missing. Building images first..."
                build_images
            fi
            initialize_pool
            show_status
            ;;
        cleanup)
            cleanup_pool
            ;;
        status)
            show_status
            ;;
        all)
            build_images
            initialize_pool
            show_status
            ;;
        help|--help|-h)
            usage
            ;;
        *)
            log_error "Unknown command: $command"
            usage
            exit 1
            ;;
    esac
}

main "$@"
