const mongoose = require('mongoose');

const GhostSessionSchema = new mongoose.Schema({
  // The user who is sharing their location
  sharerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  
  // The user(s) who can see the location
  recipientIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],

  // If this is shared in a group chat
  groupId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    default: null
  },
  
  // When the session should automatically end
  expiresAt: {
    type: Date,
    required: true,
    // This is a MongoDB TTL index. It will automatically delete
    // the document from the database when it expires.
    index: { expires: '1m' } 
  },

  // The conversationId this was shared in,
  // so we can post a "Session ended" system message.
  conversationId: {
    type: String,
    required: true
  }
  
}, { timestamps: true });

// Index for fast lookups
GhostSessionSchema.index({ recipientIds: 1 });

const GhostSession = mongoose.model('GhostSession', GhostSessionSchema);
module.exports = GhostSession;