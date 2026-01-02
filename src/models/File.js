const mongoose = require('mongoose');

const fileSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  path: {
    type: String,
    required: true
  },
  content: {
    type: String,
    default: ''
  },
  language: {
    type: String,
    default: 'plaintext'
  },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    required: true
  },
  lockedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  lockedAt: {
    type: Date,
    default: null
  },
  version: {
    type: Number,
    default: 1
  },
  lastModifiedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

// Index for faster queries
fileSchema.index({ project: 1, path: 1 }, { unique: true });

// Method to lock file
fileSchema.methods.lock = function(userId) {
  if (this.lockedBy && this.lockedBy.toString() !== userId.toString()) {
    throw new Error('File is already locked by another user');
  }
  this.lockedBy = userId;
  this.lockedAt = new Date();
  return this.save();
};

// Method to unlock file
fileSchema.methods.unlock = function(userId) {
  if (this.lockedBy && this.lockedBy.toString() !== userId.toString()) {
    throw new Error('File is locked by another user');
  }
  this.lockedBy = null;
  this.lockedAt = null;
  return this.save();
};

// Method to check if file is locked
fileSchema.methods.isLocked = function() {
  return this.lockedBy !== null;
};

// Method to check if file is locked by specific user
fileSchema.methods.isLockedBy = function(userId) {
  return this.lockedBy && this.lockedBy.toString() === userId.toString();
};

// Auto-unlock files after 5 minutes of inactivity
fileSchema.methods.checkLockTimeout = function() {
  if (this.lockedAt) {
    const lockDuration = Date.now() - this.lockedAt.getTime();
    const LOCK_TIMEOUT = 5 * 60 * 1000; // 5 minutes
    
    if (lockDuration > LOCK_TIMEOUT) {
      this.lockedBy = null;
      this.lockedAt = null;
      return this.save();
    }
  }
  return Promise.resolve(this);
};

module.exports = mongoose.model('File', fileSchema);