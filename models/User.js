// comrade-server/models/User.js
const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phoneNumber: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  avatarUrl: { type: String, default: '' },
  status: { type: String, default: 'Hey there! I am using Comrade.' },
  publicKey: { type: String, default: '' },
  pushToken: { type: String, default: '' },
  
  contacts: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  
  discoveryRadius: {
    type: Number,
    default: 100,
    min: 10,
    max: 1000
  },

  // Existing: Location Block List
  locationBlockedContacts: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],

  // --- NEW: Messaging Block List ---
  // Users in this list cannot send messages to this user
  blockedUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }]
  // --- END NEW ---

}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);