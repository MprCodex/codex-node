/**
 * Logger Utility
 * Async-safe logging that doesn't block the event loop
 * Uses setImmediate to defer logging operations
 */

const util = require('util');

// Log levels
const LOG_LEVELS = {
  ERROR: 0,
  WARN: 1,
  INFO: 2,
  DEBUG: 3,
  TRACE: 4
};

// Current log level from environment
const CURRENT_LEVEL = LOG_LEVELS[process.env.LOG_LEVEL?.toUpperCase()] ?? LOG_LEVELS.INFO;

// ANSI color codes
const COLORS = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  green: '\x1b[32m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
  bold: '\x1b[1m'
};

// Enable colors only for TTY
const useColors = process.stdout.isTTY && process.env.NO_COLOR !== '1';

/**
 * Format a log message
 * @param {string} level - Log level
 * @param {string} prefix - Logger prefix/module name
 * @param {string} message - Log message
 * @param {Object} meta - Additional metadata
 */
function formatMessage(level, prefix, message, meta = null) {
  const timestamp = new Date().toISOString();
  const levelColors = {
    ERROR: COLORS.red,
    WARN: COLORS.yellow,
    INFO: COLORS.green,
    DEBUG: COLORS.blue,
    TRACE: COLORS.gray
  };

  let formattedLevel = level.padEnd(5);
  let formattedPrefix = prefix ? `[${prefix}]` : '';

  if (useColors) {
    formattedLevel = `${levelColors[level]}${formattedLevel}${COLORS.reset}`;
    formattedPrefix = prefix ? `${COLORS.cyan}[${prefix}]${COLORS.reset}` : '';
  }

  let output = `${timestamp} ${formattedLevel} ${formattedPrefix} ${message}`;

  if (meta) {
    if (meta instanceof Error) {
      output += `\n${meta.stack || meta.message}`;
    } else if (typeof meta === 'object') {
      try {
        output += ` ${util.inspect(meta, { depth: 3, colors: useColors, compact: true })}`;
      } catch {
        output += ` [Object]`;
      }
    } else {
      output += ` ${meta}`;
    }
  }

  return output;
}

/**
 * Async-safe write to stdout/stderr
 * Uses setImmediate to avoid blocking async operations
 */
function asyncWrite(stream, message) {
  setImmediate(() => {
    stream.write(message + '\n');
  });
}

/**
 * Create a logger instance with a prefix
 * @param {string} prefix - Module/component name
 */
function createLogger(prefix = '') {
  return {
    error(message, meta = null) {
      if (CURRENT_LEVEL >= LOG_LEVELS.ERROR) {
        asyncWrite(process.stderr, formatMessage('ERROR', prefix, message, meta));
      }
    },

    warn(message, meta = null) {
      if (CURRENT_LEVEL >= LOG_LEVELS.WARN) {
        asyncWrite(process.stdout, formatMessage('WARN', prefix, message, meta));
      }
    },

    info(message, meta = null) {
      if (CURRENT_LEVEL >= LOG_LEVELS.INFO) {
        asyncWrite(process.stdout, formatMessage('INFO', prefix, message, meta));
      }
    },

    debug(message, meta = null) {
      if (CURRENT_LEVEL >= LOG_LEVELS.DEBUG) {
        asyncWrite(process.stdout, formatMessage('DEBUG', prefix, message, meta));
      }
    },

    trace(message, meta = null) {
      if (CURRENT_LEVEL >= LOG_LEVELS.TRACE) {
        asyncWrite(process.stdout, formatMessage('TRACE', prefix, message, meta));
      }
    },

    /**
     * Log with success indicator (✓)
     */
    success(message, meta = null) {
      if (CURRENT_LEVEL >= LOG_LEVELS.INFO) {
        const check = useColors ? `${COLORS.green}✓${COLORS.reset}` : '✓';
        asyncWrite(process.stdout, formatMessage('INFO', prefix, `${check} ${message}`, meta));
      }
    },

    /**
     * Log a child logger with additional prefix
     */
    child(childPrefix) {
      const newPrefix = prefix ? `${prefix}:${childPrefix}` : childPrefix;
      return createLogger(newPrefix);
    }
  };
}

// Default logger instance
const logger = createLogger();

// Named exports for specific modules
module.exports = {
  createLogger,
  logger,
  LOG_LEVELS,
  
  // Pre-created loggers for common modules
  serverLogger: createLogger('Server'),
  dbLogger: createLogger('DB'),
  dockerLogger: createLogger('Docker'),
  socketLogger: createLogger('Socket'),
  authLogger: createLogger('Auth'),
  fileLogger: createLogger('File'),
  containerLogger: createLogger('Container'),
  poolLogger: createLogger('Pool'),
  portLogger: createLogger('Port'),
  projectLogger: createLogger('Project'),
  terminalLogger: createLogger('Terminal'),
  resourceLogger: createLogger('Resource')
};
