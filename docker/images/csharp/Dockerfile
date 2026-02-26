# CodeX C# (.NET) Development Container
# Optimized for C# and .NET development

FROM mcr.microsoft.com/dotnet/sdk:8.0

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured C# .NET development environment"

# Set environment variables
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_NOLOGO=1 \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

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

# Install common .NET tools
RUN dotnet tool install --global dotnet-ef \
    && dotnet tool install --global dotnet-format

# Add .NET tools to PATH
ENV PATH="${PATH}:/root/.dotnet/tools"

# Create non-root user for security
RUN useradd -m -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
