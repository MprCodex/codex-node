# CodeX PHP Development Container
# Optimized for PHP and Laravel development

FROM php:8.3-cli-bookworm

LABEL maintainer="CodeX Team"
LABEL version="1.0"
LABEL description="Pre-configured PHP development environment"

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
    unzip \
    libzip-dev \
    libpq-dev \
    libsqlite3-dev \
    && docker-php-ext-install pdo pdo_mysql pdo_pgsql zip \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Install Composer
RUN curl -sS https://getcomposer.org/installer | php -- --install-dir=/usr/local/bin --filename=composer

# Install common PHP tools
RUN composer global require \
    laravel/installer \
    phpunit/phpunit \
    squizlabs/php_codesniffer

# Add Composer global bin to PATH
ENV PATH="${PATH}:/root/.composer/vendor/bin"

# Create non-root user for security
RUN useradd -m -s /bin/bash developer \
    && chown -R developer:developer /workspace

# Default command
CMD ["/bin/bash"]
