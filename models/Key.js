// comrade-server/models/Key.js
const mongoose = require('mongoose');

const KeySchema = new mongoose.Schema({
  userId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true, 
    unique: true 
  },
  
  // This will store the user's single public key as a Base64 string
  publicKey: { 
    type: String, 
    required: true 
  },

}, { timestamps: true });

module.exports = mongoose.model('Key', KeySchema);