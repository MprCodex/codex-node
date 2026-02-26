# CodeX Kotlin Development Container
# Optimized for Kotlin development with JVM

FROM eclipse-temurin:21-jdk

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured Kotlin development environment"

# Set environment variables
ENV JAVA_HOME=/opt/java/openjdk \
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
    unzip \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Install Kotlin compiler
ARG KOTLIN_VERSION=1.9.22
RUN curl -fsSL https://github.com/JetBrains/kotlin/releases/download/v${KOTLIN_VERSION}/kotlin-compiler-${KOTLIN_VERSION}.zip -o kotlin.zip \
    && unzip kotlin.zip -d /opt \
    && rm kotlin.zip \
    && ln -s /opt/kotlinc/bin/kotlin /usr/local/bin/kotlin \
    && ln -s /opt/kotlinc/bin/kotlinc /usr/local/bin/kotlinc

# Install Gradle for Kotlin builds
ARG GRADLE_VERSION=8.5
RUN curl -fsSL https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip -o gradle.zip \
    && unzip gradle.zip -d /opt \
    && rm gradle.zip \
    && ln -s /opt/gradle-${GRADLE_VERSION} /opt/gradle
ENV GRADLE_HOME=/opt/gradle \
    PATH="${PATH}:/opt/gradle/bin"

# Create non-root user for security
RUN useradd -m -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
