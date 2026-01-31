#!/bin/bash

# CodeX Docker Images Build Script
# This script builds all base Docker images for the container pool

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE_PREFIX="codex"
VERSION="${1:-latest}"

echo "========================================"
echo "Building CodeX Docker Images"
echo "Version: $VERSION"
echo "========================================"

# Build Python image
echo ""
echo "Building Python image..."
docker build \
    -t "${IMAGE_PREFIX}-python:${VERSION}" \
    -t "${IMAGE_PREFIX}-python:latest" \
    -f "${SCRIPT_DIR}/python/Dockerfile" \
    "${SCRIPT_DIR}/python"

echo "✓ Python image built successfully"

# Build Next.js image
echo ""
echo "Building Next.js image..."
docker build \
    -t "${IMAGE_PREFIX}-nextjs:${VERSION}" \
    -t "${IMAGE_PREFIX}-nextjs:latest" \
    -f "${SCRIPT_DIR}/nextjs/Dockerfile" \
    "${SCRIPT_DIR}/nextjs"

echo "✓ Next.js image built successfully"

# Build Node.js image
echo ""
echo "Building Node.js image..."
docker build \
    -t "${IMAGE_PREFIX}-nodejs:${VERSION}" \
    -t "${IMAGE_PREFIX}-nodejs:latest" \
    -f "${SCRIPT_DIR}/nodejs/Dockerfile" \
    "${SCRIPT_DIR}/nodejs"

echo "✓ Node.js image built successfully"

echo ""
echo "========================================"
echo "All images built successfully!"
echo "========================================"
echo ""
echo "Images created:"
docker images | grep "${IMAGE_PREFIX}-" | head -10

echo ""
echo "To verify images, run:"
echo "  docker run --rm ${IMAGE_PREFIX}-python:latest python --version"
echo "  docker run --rm ${IMAGE_PREFIX}-nextjs:latest node --version"
echo "  docker run --rm ${IMAGE_PREFIX}-nodejs:latest node --version"
