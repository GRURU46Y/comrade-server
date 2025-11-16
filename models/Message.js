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
    ref: 'User',
    required: true,
  },
  text: { // For 'text', this is the message. For media/files, this is the URL.
    type: String,
    required: true,
  },
  
  // --- THIS IS THE FIX ---
  messageType: {
    type: String,
    default: 'text',
    enum: ['text', 'image', 'video', 'audio', 'file', 'system', 'e2e'], // <-- 'e2e' IS ADDED
  },
  // --- END FIX ---

  fileName: {
    type: String,
    default: null,
  },
  fileSize: {
    type: Number, // Stored in bytes
    default: null,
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
    ref: 'Message',
    default: null,
  },
  isEdited: {
    type: Boolean,
    default: false,
  },
  reactions: [reactionSchema],
  
  isSystemMessage: {
    type: Boolean,
    default: false,
  }
}, { timestamps: true });

messageSchema.pre('save', function(next) {
  if (this.isSystemMessage && this.messageType !== 'system') {
    this.messageType = 'system';
  }
  next();
});

const Message = mongoose.model('Message', messageSchema);
module.exports = Message;