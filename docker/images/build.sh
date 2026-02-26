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

: <<'END_COMMENT'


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



# Build C image
echo ""
echo "Building C image..."
docker build \
    -t "${IMAGE_PREFIX}-c:${VERSION}" \
    -t "${IMAGE_PREFIX}-c:latest" \
    -f "${SCRIPT_DIR}/c/Dockerfile" \
    "${SCRIPT_DIR}/c"

echo "✓ C image built successfully"

# Build C++ image
echo ""
echo "Building C++ image..."
docker build \
    -t "${IMAGE_PREFIX}-cpp:${VERSION}" \
    -t "${IMAGE_PREFIX}-cpp:latest" \
    -f "${SCRIPT_DIR}/cpp/Dockerfile" \
    "${SCRIPT_DIR}/cpp"

echo "✓ C++ image built successfully"

# Build C# image
echo ""
echo "Building C# (.NET) image..."
docker build \
    -t "${IMAGE_PREFIX}-csharp:${VERSION}" \
    -t "${IMAGE_PREFIX}-csharp:latest" \
    -f "${SCRIPT_DIR}/csharp/Dockerfile" \
    "${SCRIPT_DIR}/csharp"

echo "✓ C# image built successfully"

# Build Java image
echo ""
echo "Building Java image..."
docker build \
    -t "${IMAGE_PREFIX}-java:${VERSION}" \
    -t "${IMAGE_PREFIX}-java:latest" \
    -f "${SCRIPT_DIR}/java/Dockerfile" \
    "${SCRIPT_DIR}/java"

echo "✓ Java image built successfully"

# Build React image
echo ""
echo "Building React image..."
docker build \
    -t "${IMAGE_PREFIX}-react:${VERSION}" \
    -t "${IMAGE_PREFIX}-react:latest" \
    -f "${SCRIPT_DIR}/react/Dockerfile" \
    "${SCRIPT_DIR}/react"

echo "✓ React image built successfully"

# Build Angular image
echo ""
echo "Building Angular image..."
docker build \
    -t "${IMAGE_PREFIX}-angular:${VERSION}" \
    -t "${IMAGE_PREFIX}-angular:latest" \
    -f "${SCRIPT_DIR}/angular/Dockerfile" \
    "${SCRIPT_DIR}/angular"

echo "✓ Angular image built successfully"

END_COMMENT

# Build Go image
echo ""
echo "Building Go image..."
docker build \
    -t "${IMAGE_PREFIX}-go:${VERSION}" \
    -t "${IMAGE_PREFIX}-go:latest" \
    -f "${SCRIPT_DIR}/go/Dockerfile" \
    "${SCRIPT_DIR}/go"

echo "✓ Go image built successfully"

# Build Ruby image
echo ""
echo "Building Ruby image..."
docker build \
    -t "${IMAGE_PREFIX}-ruby:${VERSION}" \
    -t "${IMAGE_PREFIX}-ruby:latest" \
    -f "${SCRIPT_DIR}/ruby/Dockerfile" \
    "${SCRIPT_DIR}/ruby"

echo "✓ Ruby image built successfully"

# Build PHP image
echo ""
echo "Building PHP image..."
docker build \
    -t "${IMAGE_PREFIX}-php:${VERSION}" \
    -t "${IMAGE_PREFIX}-php:latest" \
    -f "${SCRIPT_DIR}/php/Dockerfile" \
    "${SCRIPT_DIR}/php"

echo "✓ PHP image built successfully"

# Build HTML/CSS image
echo ""
echo "Building HTML/CSS image..."
docker build \
    -t "${IMAGE_PREFIX}-htmlcss:${VERSION}" \
    -t "${IMAGE_PREFIX}-htmlcss:latest" \
    -f "${SCRIPT_DIR}/htmlcss/Dockerfile" \
    "${SCRIPT_DIR}/htmlcss"

echo "✓ HTML/CSS image built successfully"

# Build Kotlin image
echo ""
echo "Building Kotlin image..."
docker build \
    -t "${IMAGE_PREFIX}-kotlin:${VERSION}" \
    -t "${IMAGE_PREFIX}-kotlin:latest" \
    -f "${SCRIPT_DIR}/kotlin/Dockerfile" \
    "${SCRIPT_DIR}/kotlin"

echo "✓ Kotlin image built successfully"

# Build Django image
echo ""
echo "Building Django image..."
docker build \
    -t "${IMAGE_PREFIX}-django:${VERSION}" \
    -t "${IMAGE_PREFIX}-django:latest" \
    -f "${SCRIPT_DIR}/django/Dockerfile" \
    "${SCRIPT_DIR}/django"

echo "✓ Django image built successfully"

echo ""
echo "========================================"
echo "All images built successfully!"
echo "========================================"
echo ""
echo "Images created:"
docker images | grep "${IMAGE_PREFIX}-" | head -20

echo ""
echo "To verify images, run:"
echo "  docker run --rm ${IMAGE_PREFIX}-python:latest python --version"
echo "  docker run --rm ${IMAGE_PREFIX}-nextjs:latest node --version"
echo "  docker run --rm ${IMAGE_PREFIX}-nodejs:latest node --version"
echo "  docker run --rm ${IMAGE_PREFIX}-c:latest gcc --version"
echo "  docker run --rm ${IMAGE_PREFIX}-cpp:latest g++ --version"
echo "  docker run --rm ${IMAGE_PREFIX}-csharp:latest dotnet --version"
echo "  docker run --rm ${IMAGE_PREFIX}-java:latest java --version"
echo "  docker run --rm ${IMAGE_PREFIX}-react:latest node --version"
echo "  docker run --rm ${IMAGE_PREFIX}-angular:latest ng version"
echo "  docker run --rm ${IMAGE_PREFIX}-go:latest go version"
echo "  docker run --rm ${IMAGE_PREFIX}-ruby:latest ruby --version"
echo "  docker run --rm ${IMAGE_PREFIX}-php:latest php --version"
echo "  docker run --rm ${IMAGE_PREFIX}-htmlcss:latest node --version"
echo "  docker run --rm ${IMAGE_PREFIX}-kotlin:latest kotlin -version"
echo "  docker run --rm ${IMAGE_PREFIX}-django:latest python --version"

