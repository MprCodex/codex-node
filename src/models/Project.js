const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    default: ''
  },
  team: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Team',
    required: true
  },
  language: {
    type: String,
    required: true,
    enum: ['javascript', 'python', 'java', 'cpp', 'go', 'rust', 'typescript', 'ruby', 'php']
  },
  framework: {
    type: String,
    default: 'none'
  },
  containerId: {
    type: String,
    default: null
  },
  containerStatus: {
    type: String,
    enum: ['stopped', 'starting', 'running', 'error'],
    default: 'stopped'
  },
  files: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'File'
  }],
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  }
}, {
  timestamps: true
});

// Clean up container when project is deleted
projectSchema.pre('remove', async function(next) {
  try {
    // Delete all associated files
    await mongoose.model('File').deleteMany({ project: this._id });
    
    // Stop and remove container if exists
    if (this.containerId) {
      const docker = require('../utils/docker');
      await docker.stopContainer(this.containerId);
      await docker.removeContainer(this.containerId);
    }
    
    next();
  } catch (error) {
    next(error);
  }
});

module.exports = mongoose.model('Project', projectSchema);