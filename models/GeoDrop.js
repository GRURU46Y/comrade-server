// comrade-server/models/GeoDrop.js
const mongoose = require('mongoose');

// Re-using the GeoJSON Point schema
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

const GeoDropSchema = new mongoose.Schema({
  // The user who created the drop
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  
  // The single user who can discover this drop
  recipientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  
  // The physical location of the drop
  location: {
    type: GeoJsonPointSchema,
    required: true
  },
  
  // The Cloudinary URL pointing to the *encrypted* file
  encryptedUrl: {
    type: String,
    required: true
  },
  
  // Simple boolean to track if the drop has been found
  isDiscovered: {
    type: Boolean,
    default: false
  },

  // Automatically delete drops after 7 days
  createdAt: {
    type: Date,
    default: Date.now,
    expires: '7d' // 7-day lifetime
  }
});

// Create the 2dsphere index for efficient location-based queries
GeoDropSchema.index({ location: '2dsphere' });

const GeoDrop = mongoose.model('GeoDrop', GeoDropSchema);
module.exports = GeoDrop;