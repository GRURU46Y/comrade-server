// comrade-server/models/User.js
const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phoneNumber: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  avatarUrl: { type: String, default: '' },
  status: { type: String, default: 'Hey there! I am using Comrade.' },
  // This will store the user's public key, which is safe to share
  publicKey: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);