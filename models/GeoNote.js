// comrade-server/models/GeoNote.js
const mongoose = require('mongoose');

// We'll reuse this sub-schema for the location
const GeoJsonPointSchema = new mongoose.Schema({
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

const GeoNoteSchema = new mongoose.Schema({
  // The user who created the note
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  
  // An array of user IDs who are allowed to see this note
  // This is typically a subset of the creator's contacts
  visibleTo: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  
  // The physical location of the note
  location: {
    type: GeoJsonPointSchema,
    required: true
  },
  
  // The content of the note
  message: {
    type: String,
    required: true,
    trim: true,
    maxLength: 280 // Like a tweet
  },
  
  // An array of user IDs who have already discovered this note
  // This prevents sending duplicate notifications
  discoveredBy: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],

  // Automatically delete notes after 30 days to keep the DB clean
  createdAt: {
    type: Date,
    default: Date.now,
    expires: '30d' // Automatically deletes the document after 30 days
  }
});

// --- CRITICAL ---
// This index allows us to perform efficient geospatial queries
// (e.g., "find all notes near this user's current location")
GeoNoteSchema.index({ location: '2dsphere' });
GeoNoteSchema.index({ visibleTo: 1 }); // Index for fast lookups of who can see notes

const GeoNote = mongoose.model('GeoNote', GeoNoteSchema);
module.exports = GeoNote;