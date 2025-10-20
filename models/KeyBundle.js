// comrade-server/models/KeyBundle.js
const mongoose = require('mongoose');

const KeyBundleSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  registrationId: { type: Number, required: true },
  identityKey: { type: String, required: true }, // Public Identity Key (Base64)
  signedPreKey: { // Signed Public PreKey
    keyId: Number,
    publicKey: String, // Base64
    signature: String, // Base64
  },
  oneTimePreKeys: [{ // Array of Public One-Time PreKeys
    keyId: Number,
    publicKey: String, // Base64
  }],
}, { timestamps: true });

module.exports = mongoose.model('KeyBundle', KeyBundleSchema);