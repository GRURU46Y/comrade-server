// comrade-server/models/User.js
const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phoneNumber: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  avatarUrl: { type: String, default: '' },
  status: { type: String, default: 'Hey there! I am using Comrade.' },
  publicKey: { type: String, default: '' },
  
  // --- NEW FIELD ---
  pushToken: { type: String, default: '' }, // Stores the Expo Push Token
  
  // --- ADD THIS FIELD ---
  // This array will store the ObjectIds of other users who are contacts
  contacts: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }]
  // ----------------------

}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);