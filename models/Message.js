// comrade-server/models/Message.js
const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  conversationId: {
    type: String,
    required: true,
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User', // References the User model
    required: true,
  },
  text: {
    type: String,
    required: true,
  },
  isRead: {
    type: Boolean,
    default: false,
  },
  isGroupChat: {
    type: Boolean,
    default: false,
  },
  // --- NEW FIELD for Replies ---
  repliedToMessageId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message', // References itself (the Message model)
    default: null, // Default is null (not a reply)
  }
  // ---------------------------
}, { timestamps: true });

const Message = mongoose.model('Message', messageSchema);
module.exports = Message;