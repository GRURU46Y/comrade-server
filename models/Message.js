// comrade-server/models/Message.js
const mongoose = require('mongoose');

const reactionSchema = new mongoose.Schema({
  emoji: {
    type: String,
    required: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  }
});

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
  repliedToMessageId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message', // References itself (the Message model)
    default: null,
  },
  isEdited: {
    type: Boolean,
    default: false,
  },
  // --- NEW FIELD ---
  reactions: [reactionSchema] // Array of reaction objects
  // -----------------
}, { timestamps: true });

const Message = mongoose.model('Message', messageSchema);
module.exports = Message;