// comrade-server/models/SafeCircle.js
const mongoose = require('mongoose');

// This defines the structure for a destination point
const geoJsonPointSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['Point'],
    required: true,
    default: 'Point'
  },
  coordinates: {
    type: [Number], // [longitude, latitude]
    required: true
  }
});

const SafeCircleSchema = new mongoose.Schema({
  // Who started this session?
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  
  // Which users are monitoring this session?
  members: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  
  // Where is the user going?
  destination: {
    type: geoJsonPointSchema,
    required: true,
  },

  // Is this session currently active?
  isActive: {
    type: Boolean,
    default: true,
  },
  
  // When did the session start?
  createdAt: {
    type: Date,
    default: Date.now,
  },

  // When should this session automatically end? (e.g., 4 hours)
  // This is a safety net to clean up old sessions.
  expiresAt: {
    type: Date,
    default: () => new Date(Date.now() + 4 * 60 * 60 * 1000), // Default: 4 hours
    index: { expires: '1m' } // MongoDB will auto-delete docs 1 min after this time
  }
});

// Create a 2dsphere index to allow for efficient location-based queries
SafeCircleSchema.index({ destination: '2dsphere' });

const SafeCircle = mongoose.model('SafeCircle', SafeCircleSchema);
module.exports = SafeCircle;